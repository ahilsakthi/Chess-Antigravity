package org.grandmasterforge.app

import com.getcapacitor.PluginCall

// PluginCall.getLong/getInt only accept the exact boxed type org.json produced (e.g. 0 arrives as Integer,
// 1.7e12 as Long, 2.5 as Double). These helpers accept any JSON number.

fun PluginCall.numberLong(name: String): Long? = (data.opt(name) as? Number)?.toLong()

fun PluginCall.numberInt(name: String): Int? = (data.opt(name) as? Number)?.toInt()
