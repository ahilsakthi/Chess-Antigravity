package org.grandmasterforge.app.engine

import android.util.Log
import java.io.BufferedReader
import java.io.BufferedWriter
import java.io.File
import java.io.IOException
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

/**
 * Runs one UCI engine executable as a child process and pipes UCI text over stdin/stdout.
 *
 * Threads: one writer thread (ordered stdin writes), one stdout pump (batches whatever output is
 * immediately available, then hands it to [Listener.onLines]), one stderr drain (logcat only).
 * When the process ends, [Listener.onExit] is called once from the stdout pump thread after all
 * output has been delivered; `expected` is true only after [quit].
 */
class UciProcessHost(
    private val tag: String,
    private val binary: File,
    private val workingDir: File,
    private val args: List<String>,
    private val listener: Listener,
) {
    interface Listener {
        fun onLines(lines: List<String>)
        fun onExit(exitCode: Int, expected: Boolean)
    }

    @Volatile private var process: Process? = null
    @Volatile private var writer: BufferedWriter? = null
    @Volatile private var quitting = false
    private val generation = AtomicInteger(0)
    // Created per process start and shut down when that process has exited, so restarts never leak threads.
    @Volatile private var writeExecutor: ExecutorService? = null

    val isRunning: Boolean
        get() = process?.isAlive == true

    @Synchronized
    @Throws(IOException::class)
    fun start() {
        if (isRunning) return
        if (!binary.isFile) throw IOException("engine binary not found: ${binary.name}")
        if (!binary.canExecute()) throw IOException("engine binary is not executable: ${binary.name}")
        quitting = false
        val gen = generation.incrementAndGet()
        val executor = Executors.newSingleThreadExecutor { r ->
            Thread(r, "$tag-stdin").apply { isDaemon = true }
        }
        val p = try {
            ProcessBuilder(listOf(binary.absolutePath) + args)
                .directory(workingDir)
                .redirectErrorStream(false)
                .start()
        } catch (e: IOException) {
            executor.shutdown()
            throw e
        }
        process = p
        writeExecutor = executor
        writer = BufferedWriter(OutputStreamWriter(p.outputStream, Charsets.UTF_8))
        thread(name = "$tag-stdout", isDaemon = true) { pumpStdout(p, gen) }
        thread(name = "$tag-stderr", isDaemon = true) {
            try {
                p.errorStream.bufferedReader(Charsets.UTF_8).forEachLine { Log.w(tag, "stderr: $it") }
            } catch (_: IOException) {
                // process ended
            }
        }
    }

    /** Queues one or more UCI commands (newline-separated) for stdin. */
    fun send(commands: String) {
        val w = writer ?: throw IllegalStateException("engine not running")
        val executor = writeExecutor ?: throw IllegalStateException("engine not running")
        val lines = commands.split('\n').map { it.trimEnd('\r') }.filter { it.isNotEmpty() }
        try {
            executor.execute {
                try {
                    synchronized(w) {
                        for (l in lines) {
                            w.write(l)
                            w.write("\n")
                        }
                        w.flush()
                    }
                } catch (e: IOException) {
                    Log.w(tag, "stdin write failed (engine exited?)", e)
                }
            }
        } catch (e: RejectedExecutionException) {
            throw IllegalStateException("engine not running", e) // process exited and its executor was shut down
        }
    }

    /** Graceful shutdown: "quit", then force-kill if the engine has not exited after 1 s. */
    fun quit() {
        val p = process ?: return
        quitting = true
        try {
            send("quit")
        } catch (_: IllegalStateException) {
            // already gone
        }
        thread(name = "$tag-reaper", isDaemon = true) {
            try {
                if (!p.waitFor(1000, TimeUnit.MILLISECONDS)) p.destroy()
            } catch (_: InterruptedException) {
                p.destroy()
            }
        }
    }

    /** Hard kill without "quit" — treated as a crash (used by tests and the M1 fallback gate). */
    fun kill() {
        process?.destroy()
    }

    private fun pumpStdout(p: Process, gen: Int) {
        val reader = BufferedReader(InputStreamReader(p.inputStream, Charsets.UTF_8))
        val batch = ArrayList<String>(MAX_BATCH)
        try {
            while (true) {
                val line = reader.readLine() ?: break
                if (line.isNotBlank()) batch.add(line.trimEnd())
                // Flush when nothing more is immediately readable, so batches never wait on future output.
                if (batch.isNotEmpty() && (batch.size >= MAX_BATCH || !reader.ready())) {
                    listener.onLines(ArrayList(batch))
                    batch.clear()
                }
            }
        } catch (_: IOException) {
            // stream closed: process died or was destroyed
        }
        if (batch.isNotEmpty()) listener.onLines(ArrayList(batch))
        val code = try {
            p.waitFor()
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
            -1
        }
        if (gen == generation.get()) {
            process = null
            writer = null
            writeExecutor?.shutdown() // lets queued writes drain (they fail quietly), then the thread ends
            writeExecutor = null
            listener.onExit(code, quitting)
        }
    }

    companion object {
        private const val MAX_BATCH = 64
    }
}
