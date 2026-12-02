package com.wingedsheep.gameserver.otaria.simulation

import kotlinx.serialization.Serializable
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.attribute.BasicFileAttributes
import java.time.Instant

@Serializable
data class OtariaSimulationBatchItem(
    val batchId: String,
    val jsonlFile: String,
    val summary: OtariaBatchSummary?,
    val startedAt: String?,
    val finishedAt: String?,
    val durationSeconds: Long?,
)

@Serializable
data class OtariaSimulationSeatSummary(
    val playerId: String,
    val campaignProfile: String,
    val startingLocation: String,
    val boosterId: String?,
)

@Serializable
data class OtariaSimulationMatchSummary(
    val matchId: String,
    val timestamp: String,
    val seed: Long,
    val playerCount: Int,
    val status: String,
    val winnerId: String?,
    val totalTurns: Int,
    val totalActions: Int,
    val reason: String,
    val failureType: String?,
    val totalResourceChanges: Int = 0,
    val seats: List<OtariaSimulationSeatSummary> = emptyList(),
    val campaignActionsByProfile: Map<String, Map<String, Int>> = emptyMap(),
)

class OtariaSimulationResultsService(
    private val output: Path = Path.of(OtariaSimulationConfig().output),
) {
    private val roots: List<Path> = buildList {
        add(output)
        if (!output.isAbsolute) {
            val cwd = Path.of("").toAbsolutePath().normalize()
            add(cwd.resolve(output).normalize())
            add(cwd.resolve("game-server").resolve(output).normalize())
            cwd.parent?.let { add(it.resolve(output).normalize()) }
            if (cwd.fileName?.toString() == "game-server") {
                add(cwd.resolve(output).normalize())
                add(cwd.resolve("../").resolve(output).normalize())
            }
        }
    }.distinct()

    fun batches(): List<OtariaSimulationBatchItem> {
        val summaries = linkedMapOf<String, OtariaBatchSummary>()
        val jsonlFiles = mutableListOf<Path>()
        roots.filter(Files::isDirectory).forEach { root ->
            Files.list(root).use { paths ->
                paths.forEach { path ->
                    val name = path.fileName.toString()
                    if (Files.isRegularFile(path) && name.matches(Regex("batch-.+-summary\\.json"))) {
                        val batchId = name.removePrefix("batch-").removeSuffix("-summary.json")
                        summaries[batchId] = OtariaBatchRunner.json.decodeFromString<OtariaBatchSummary>(
                            Files.readString(path),
                        )
                    } else if (Files.isRegularFile(path) && name.matches(Regex("batch-.+\\.jsonl"))) {
                        jsonlFiles.add(path)
                    }
                }
            }
        }
        val distinctJsonlFiles = jsonlFiles.distinctBy { it.fileName.toString() }
            .sortedWith(Comparator.comparingLong<Path> {
                Files.readAttributes(it, BasicFileAttributes::class.java).lastModifiedTime().toMillis()
            }.reversed())
        return distinctJsonlFiles.map { path ->
            val name = path.fileName.toString()
            val batchId = name.removePrefix("batch-").removeSuffix(".jsonl")
            val summary = summaries[batchId]
            val firstTimestamp = Files.newBufferedReader(path).use { reader ->
                reader.readLine()?.takeIf(String::isNotBlank)?.let { line ->
                    try {
                        OtariaBatchRunner.json.decodeFromString<OtariaMatchLog>(line).metadata.timestamp
                    } catch (_: Exception) {
                        null
                    }
                }
            }
            val startedAt = summary?.startedAt ?: firstTimestamp
            val finishedAt = Instant.ofEpochMilli(
                Files.readAttributes(path, BasicFileAttributes::class.java).lastModifiedTime().toMillis(),
            ).toString().takeIf { firstTimestamp != null }
                ?: summary?.finishedAt
            val durationSeconds = if (startedAt != null && finishedAt != null) {
                try {
                    java.time.Duration.between(Instant.parse(startedAt), Instant.parse(finishedAt)).seconds.coerceAtLeast(0)
                } catch (_: Exception) {
                    summary?.durationSeconds
                }
            } else summary?.durationSeconds
            OtariaSimulationBatchItem(
                batchId, name, summary, startedAt, finishedAt, durationSeconds,
            )
        }
    }

    fun matches(batchId: String): List<OtariaSimulationMatchSummary> {
        requireBatchId(batchId)
        val path = findJsonl(batchId)
            ?: throw IllegalArgumentException("Unknown Otaria simulation batch")
        return Files.readAllLines(path).filter(String::isNotBlank).map { line ->
            val log = OtariaBatchRunner.json.decodeFromString<OtariaMatchLog>(line)
            val actionsByProfile = sortedMapOf<String, MutableMap<String, Int>>()
            log.turns.forEach { turn ->
                turn.chosenActions.forEach { choice ->
                    val profile = turn.campaignProfiles[choice.playerId]
                        ?: log.metadata.seats.firstOrNull { it.playerId == choice.playerId }?.campaignProfile
                    if (profile != null) {
                        val counts = actionsByProfile.getOrPut(profile.name) { sortedMapOf() }
                        val action = choice.action.name
                        counts[action] = (counts[action] ?: 0) + 1
                    }
                }
            }
            OtariaSimulationMatchSummary(
                matchId = log.metadata.matchId,
                timestamp = log.metadata.timestamp,
                seed = log.metadata.seed,
                playerCount = log.metadata.playerCount,
                status = log.outcome.status,
                winnerId = log.outcome.winnerId?.value,
                totalTurns = log.outcome.totalTurns,
                totalActions = log.outcome.totalActions,
                reason = log.outcome.reason,
                failureType = log.failure?.type,
                totalResourceChanges = log.turns.sumOf { turn ->
                    turn.steps.sumOf { step ->
                        step.changes.count { change ->
                            change.before != change.after
                        }
                    }
                },
                seats = log.metadata.seats.map {
                    OtariaSimulationSeatSummary(
                        it.playerId.value,
                        it.campaignProfile.name,
                        it.startingLocation.name,
                        it.boosterId,
                    )
                },
                campaignActionsByProfile = actionsByProfile.mapValues { it.value.toMap() },
            )
        }
    }

    fun match(batchId: String, matchId: String): OtariaMatchLog {
        requireBatchId(batchId)
        require(matchId.matches(Regex("[A-Za-z0-9._-]+"))) { "Invalid Otaria match ID" }
        val path = findJsonl(batchId)
            ?: throw IllegalArgumentException("Unknown Otaria simulation batch")
        return Files.readAllLines(path).filter(String::isNotBlank)
            .map { OtariaBatchRunner.json.decodeFromString<OtariaMatchLog>(it) }
            .firstOrNull { it.metadata.matchId == matchId }
            ?: throw IllegalArgumentException("Unknown Otaria simulation match")
    }

    private fun findJsonl(batchId: String): Path? =
        roots.map { it.resolve("batch-$batchId.jsonl") }.firstOrNull(Files::isRegularFile)

    private fun requireBatchId(batchId: String) {
        require(batchId.matches(Regex("[A-Za-z0-9._-]+"))) { "Invalid Otaria simulation batch ID" }
    }
}
