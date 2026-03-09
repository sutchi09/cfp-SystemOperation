@file:JvmName("MobileDataRetrievalTester")

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import java.net.URI
import java.net.URLEncoder
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.nio.charset.StandardCharsets
import java.time.Duration
import java.util.Base64

/**
 * Mobile API tester (Kotlin version)
 *
 * Lambda: backend/api/mobile/data_retrieval_tester/lambda_function.py と同等の疎通確認用途
 * 1) Cognito client_credentials でトークン取得
 * 2) Facilities API 呼び出し
 * 3) モードが SENSOR_EXPORT の場合は export API 呼び出し
 *
 * 実行モード:
 * - FACILITIES
 * - SENSOR_EXPORT
 *
 * 依存関係（例: Gradle）
 * implementation("com.fasterxml.jackson.core:jackson-databind:2.18.2")
 */
object MobileDataRetrievalTester {
    private val mapper = ObjectMapper()
    private val client: HttpClient = HttpClient.newBuilder()
        .connectTimeout(Duration.ofSeconds(20))
        .build()

    // ===== Cognito 設定（ここに正しい値を設定）=====
    private const val COGNITO_DOMAIN = "REPLACE_ME.auth.ap-northeast-1.amazoncognito.com"
    private const val COGNITO_CLIENT_ID = "REPLACE_ME"
    private const val COGNITO_CLIENT_SECRET = "REPLACE_ME"
    private const val COGNITO_SCOPE = "" // 例: api.cfp-upload/facilities.read

    // ===== API 設定（固定値埋め込みで利用）=====
    private const val FACILITIES_API_URL = "https://REPLACE_ME.execute-api.ap-northeast-1.amazonaws.com/prod/v1/facilities"
    private const val SENSOR_EXPORT_API_URL = "https://REPLACE_ME.execute-api.ap-northeast-1.amazonaws.com/prod/v1/sensor-configs/current/export"

    private const val MODE = "FACILITIES" // FACILITIES | SENSOR_EXPORT
    private const val ACTIVE_ONLY = "true"
    private const val DEFAULT_FACILITY_ID = "" // 例: matsuo_1
    private const val AUTO_SELECT_FIRST_FACILITY = true

    @JvmStatic
    fun main(args: Array<String>) {
        require(MODE == "FACILITIES" || MODE == "SENSOR_EXPORT") {
            "MODE must be FACILITIES or SENSOR_EXPORT"
        }

        val tokenRes = getAccessToken()
        val accessToken = tokenRes["access_token"]?.asText()
            ?: error("access_token not found in token response")

        val facilitiesRes = callFacilitiesApi(accessToken)
        println("=== Facilities Response ===")
        println(pretty(facilitiesRes))

        if (MODE == "FACILITIES") return

        val selectedFacilityId = resolveFacilityId(facilitiesRes)
        val exportRes = callSensorExportApi(accessToken, selectedFacilityId)
        println("=== Sensor Export Response ===")
        println(pretty(exportRes))
    }

    private fun getAccessToken(): JsonNode {
        val tokenUrl = "https://$COGNITO_DOMAIN/oauth2/token"
        val auth = Base64.getEncoder()
            .encodeToString("$COGNITO_CLIENT_ID:$COGNITO_CLIENT_SECRET".toByteArray(StandardCharsets.UTF_8))

        val params = mutableListOf("grant_type=client_credentials")
        if (COGNITO_SCOPE.isNotBlank()) {
            params += "scope=${urlEnc(COGNITO_SCOPE)}"
        }
        val body = params.joinToString("&")

        val req = HttpRequest.newBuilder()
            .uri(URI.create(tokenUrl))
            .timeout(Duration.ofSeconds(20))
            .header("Authorization", "Basic $auth")
            .header("Content-Type", "application/x-www-form-urlencoded")
            .POST(HttpRequest.BodyPublishers.ofString(body))
            .build()

        val res = client.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8))
        if (res.statusCode() !in 200..299) {
            error("Token request failed: status=${res.statusCode()}, body=${res.body()}")
        }
        return mapper.readTree(res.body())
    }

    private fun callFacilitiesApi(accessToken: String): JsonNode {
        val url = if (FACILITIES_API_URL.contains("?")) {
            FACILITIES_API_URL
        } else {
            "$FACILITIES_API_URL?activeOnly=${urlEnc(ACTIVE_ONLY)}"
        }
        val req = HttpRequest.newBuilder()
            .uri(URI.create(url))
            .timeout(Duration.ofSeconds(20))
            .header("Authorization", "Bearer $accessToken")
            .header("Accept", "application/json")
            .GET()
            .build()

        val res = client.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8))
        if (res.statusCode() !in 200..299) {
            error("Facilities API failed: status=${res.statusCode()}, body=${res.body()}")
        }
        return mapper.readTree(res.body())
    }

    private fun resolveFacilityId(facilitiesRes: JsonNode): String {
        if (DEFAULT_FACILITY_ID.isNotBlank()) return DEFAULT_FACILITY_ID

        if (AUTO_SELECT_FIRST_FACILITY) {
            val items = facilitiesRes.path("items")
            if (items.isArray && items.size() > 0) {
                val first = items[0].path("facilityId").asText("")
                if (first.isNotBlank()) return first
            }
        }
        error("facilityId not found. Set DEFAULT_FACILITY_ID or enable AUTO_SELECT_FIRST_FACILITY.")
    }

    private fun callSensorExportApi(accessToken: String, facilityId: String): JsonNode {
        val reqBody = mapOf(
            "facilityId" to facilityId,
            "fileType" to "csv",
            "locale" to "ja-JP",
            "timeZone" to "Asia/Tokyo"
        )

        val req = HttpRequest.newBuilder()
            .uri(URI.create(SENSOR_EXPORT_API_URL))
            .timeout(Duration.ofSeconds(30))
            .header("Authorization", "Bearer $accessToken")
            .header("Content-Type", "application/json")
            .header("Accept", "application/json")
            .POST(HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(reqBody)))
            .build()

        val res = client.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8))
        if (res.statusCode() !in 200..299) {
            error("Sensor export API failed: status=${res.statusCode()}, body=${res.body()}")
        }
        return mapper.readTree(res.body())
    }

    private fun pretty(node: JsonNode): String =
        mapper.writerWithDefaultPrettyPrinter().writeValueAsString(node)

    private fun urlEnc(v: String): String =
        URLEncoder.encode(v, StandardCharsets.UTF_8)
}

