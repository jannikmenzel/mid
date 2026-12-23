package app.midori

import android.app.Activity
import android.content.Intent
import androidx.activity.result.ActivityResult
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.ActiveCaloriesBurnedRecord
import androidx.health.connect.client.records.BodyFatRecord
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.WeightRecord
import androidx.health.connect.client.records.metadata.DataOrigin
import androidx.health.connect.client.request.AggregateGroupByPeriodRequest
import androidx.health.connect.client.request.AggregateRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.Period
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

@InvokeArg
class ReadArgs {
  var days: Int = 30
}

@TauriPlugin
class HealthPlugin(private val activity: Activity) : Plugin(activity) {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private val steps = HealthPermission.getReadPermission(StepsRecord::class)
  private val calories = HealthPermission.getReadPermission(ActiveCaloriesBurnedRecord::class)
  private val exercise = HealthPermission.getReadPermission(ExerciseSessionRecord::class)
  private val sleep = HealthPermission.getReadPermission(SleepSessionRecord::class)
  private val weight = HealthPermission.getReadPermission(WeightRecord::class)
  private val bodyFat = HealthPermission.getReadPermission(BodyFatRecord::class)
  private val client by lazy { HealthConnectClient.getOrCreate(activity.applicationContext) }

  @Command
  fun status(invoke: Invoke) = answer(invoke) { currentStatus() }

  @Command
  fun connect(invoke: Invoke) {
    if (availability() != "available") {
      status(invoke)
      return
    }
    try {
      val intent = PermissionController.createRequestPermissionResultContract()
        .createIntent(activity, setOf(steps, calories, exercise, sleep, weight, bodyFat))
      activity.runOnUiThread { startActivityForResult(invoke, intent, "permissionResult") }
    } catch (e: Exception) {
      invoke.reject(e.message ?: e.toString())
    }
  }

  @Command
  fun openSettings(invoke: Invoke) {
    activity.runOnUiThread {
      try {
        activity.startActivity(Intent(HealthConnectClient.ACTION_HEALTH_CONNECT_SETTINGS))
        invoke.resolve()
      } catch (e: Exception) {
        invoke.reject(e.message ?: e.toString())
      }
    }
  }

  @ActivityCallback
  private fun permissionResult(invoke: Invoke, result: ActivityResult) = status(invoke)

  @Command
  fun read(invoke: Invoke) {
    val days = invoke.parseArgs(ReadArgs::class.java).days.coerceIn(1, 30)
    answer(invoke) {
      val granted = client.permissionController.getGrantedPermissions()
      JSObject().apply {
        put("days", readDays(days, granted))
        put("workouts", readWorkouts(days, granted))
        put("sleep", readSleep(days, granted))
        put("body", readBody(days, granted))
      }
    }
  }

  private fun answer(invoke: Invoke, block: suspend () -> JSObject) {
    scope.launch {
      try {
        invoke.resolve(block())
      } catch (e: CancellationException) {
        throw e
      } catch (e: SecurityException) {
        invoke.reject(e.message ?: e.toString(), "permission")
      } catch (e: Exception) {
        val message = e.message ?: e.toString()
        val limited = message.contains("quota", ignoreCase = true) || message.contains("rate limit", ignoreCase = true)
        invoke.reject(message, if (limited) "rate_limit" else null)
      }
    }
  }

  private fun availability() = when (HealthConnectClient.getSdkStatus(activity)) {
    HealthConnectClient.SDK_AVAILABLE -> "available"
    HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> "update_required"
    else -> "unsupported"
  }

  private suspend fun currentStatus(): JSObject {
    val availability = availability()
    val granted = if (availability == "available") client.permissionController.getGrantedPermissions() else emptySet()
    return JSObject().apply {
      put("availability", availability)
      put("steps", steps in granted)
      put("active_calories", calories in granted)
      put("exercise", exercise in granted)
      put("sleep", sleep in granted)
      put("weight", weight in granted)
      put("body_fat", bodyFat in granted)
    }
  }

  private suspend fun readDays(days: Int, granted: Set<String>): JSArray {
    val metrics = buildSet {
      if (steps in granted) add(StepsRecord.COUNT_TOTAL)
      if (calories in granted) add(ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL)
    }
    val result = JSArray()
    if (metrics.isEmpty()) return result
    val today = LocalDate.now()
    val range = TimeRangeFilter.between(
      today.minusDays(days - 1L).atStartOfDay(),
      today.plusDays(1).atStartOfDay(),
    )
    suspend fun totals(origins: Set<DataOrigin>) =
      client.aggregateGroupByPeriod(AggregateGroupByPeriodRequest(metrics, range, Period.ofDays(1), origins))
    val origins = totals(emptySet()).flatMap { it.result.dataOrigins }.toSet()
    val sources = origins.flatMap { totals(setOf(it)) }.groupBy { it.startTime.toLocalDate() }
    for ((date, buckets) in sources.toSortedMap()) {
      val count = buckets.mapNotNull { it.result[StepsRecord.COUNT_TOTAL] }.maxOrNull()
      val energy = buckets.mapNotNull { it.result[ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL]?.inKilocalories }.maxOrNull()
      if (count == null && energy == null) continue
      result.put(JSObject().apply {
        put("date", date.toString())
        count?.let { put("steps", it) }
        energy?.let { put("active_kcal", it) }
      })
    }
    return result
  }

  private suspend fun readWorkouts(days: Int, granted: Set<String>): JSArray {
    val result = JSArray()
    if (exercise !in granted) return result
    val range = TimeRangeFilter.between(
      LocalDate.now().minusDays(days - 1L).atStartOfDay(),
      LocalDateTime.now(),
    )
    var page: String? = null
    do {
      val response = client.readRecords(ReadRecordsRequest(ExerciseSessionRecord::class, range, pageToken = page))
      for (session in response.records) {
        val start = session.startTime.atZone(session.startZoneOffset ?: ZoneId.systemDefault())
        val energy = if (calories in granted) {
          client.aggregate(
            AggregateRequest(
              setOf(ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL),
              TimeRangeFilter.between(session.startTime, session.endTime),
            ),
          )[ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL]
        } else {
          null
        }
        result.put(JSObject().apply {
          put("id", session.metadata.id)
          put("date", start.toLocalDate().toString())
          put("start_time", start.format(DateTimeFormatter.ofPattern("HH:mm")))
          put("minutes", Duration.between(session.startTime, session.endTime).toMinutes())
          put("exercise_type", session.exerciseType)
          session.title?.let { put("title", it) }
          energy?.let { put("active_kcal", it.inKilocalories) }
        })
      }
      page = response.pageToken
    } while (!page.isNullOrEmpty())
    return result
  }

  private suspend fun readSleep(days: Int, granted: Set<String>): JSArray {
    val result = JSArray()
    if (sleep !in granted) return result
    val range = TimeRangeFilter.between(
      LocalDate.now().minusDays(days - 1L).atStartOfDay(),
      LocalDateTime.now(),
    )
    val time = DateTimeFormatter.ofPattern("HH:mm")
    var page: String? = null
    do {
      val response = client.readRecords(ReadRecordsRequest(SleepSessionRecord::class, range, pageToken = page))
      for (session in response.records) {
        val start = session.startTime.atZone(session.startZoneOffset ?: ZoneId.systemDefault())
        val end = session.endTime.atZone(session.endZoneOffset ?: ZoneId.systemDefault())
        result.put(JSObject().apply {
          put("id", session.metadata.id)
          put("date", end.toLocalDate().toString())
          put("start_time", start.format(time))
          put("end_time", end.format(time))
          put("minutes", Duration.between(session.startTime, session.endTime).toMinutes())
          putPhases(session.stages)
        })
      }
      page = response.pageToken
    } while (!page.isNullOrEmpty())
    return result
  }

  private suspend fun readBody(days: Int, granted: Set<String>): JSArray {
    val result = JSArray()
    val range = TimeRangeFilter.between(
      LocalDate.now().minusDays(days - 1L).atStartOfDay(),
      LocalDateTime.now(),
    )
    if (weight in granted) {
      var page: String? = null
      do {
        val response = client.readRecords(ReadRecordsRequest(WeightRecord::class, range, pageToken = page))
        for (record in response.records) {
          result.put(measured(record.time, record.zoneOffset).apply { put("weight_kg", record.weight.inKilograms) })
        }
        page = response.pageToken
      } while (!page.isNullOrEmpty())
    }
    if (bodyFat in granted) {
      var page: String? = null
      do {
        val response = client.readRecords(ReadRecordsRequest(BodyFatRecord::class, range, pageToken = page))
        for (record in response.records) {
          result.put(measured(record.time, record.zoneOffset).apply { put("body_fat_percent", record.percentage.value) })
        }
        page = response.pageToken
      } while (!page.isNullOrEmpty())
    }
    return result
  }

  private fun measured(instant: Instant, offset: ZoneOffset?): JSObject {
    val local = instant.atZone(offset ?: ZoneId.systemDefault())
    return JSObject().apply {
      put("minute", Math.floorDiv(instant.epochSecond, 60L))
      put("date", local.toLocalDate().toString())
      put("time", local.format(DateTimeFormatter.ofPattern("HH:mm")))
    }
  }

  private fun JSObject.putPhases(stages: List<SleepSessionRecord.Stage>) {
    if (stages.isEmpty()) return
    fun minutes(vararg kinds: Int) = stages.filter { it.stage in kinds }
      .fold(Duration.ZERO) { sum, stage -> sum + Duration.between(stage.startTime, stage.endTime) }
      .toMinutes()
    put(
      "awake_minutes",
      minutes(
        SleepSessionRecord.STAGE_TYPE_AWAKE,
        SleepSessionRecord.STAGE_TYPE_AWAKE_IN_BED,
        SleepSessionRecord.STAGE_TYPE_OUT_OF_BED,
      ),
    )
    val deep = minutes(SleepSessionRecord.STAGE_TYPE_DEEP)
    val light = minutes(SleepSessionRecord.STAGE_TYPE_LIGHT)
    val rem = minutes(SleepSessionRecord.STAGE_TYPE_REM)
    if (deep + light + rem == 0L) return
    put("deep_minutes", deep)
    put("light_minutes", light)
    put("rem_minutes", rem)
  }
}
