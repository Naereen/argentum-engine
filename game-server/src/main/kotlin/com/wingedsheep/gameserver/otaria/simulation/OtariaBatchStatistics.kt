package com.wingedsheep.gameserver.otaria.simulation

import com.wingedsheep.engine.otaria.OtariaCampaignProfile
import kotlinx.serialization.Serializable
import kotlin.math.sqrt

@Serializable
data class OtariaDescriptiveStatistics(
    val count: Int,
    val min: Double?,
    val max: Double?,
    val mean: Double?,
    val median: Double?,
    val variance: Double?,
    val standardDeviation: Double?,
) {
    companion object {
        fun of(values: List<Double>): OtariaDescriptiveStatistics {
            require(values.all { it.isFinite() }) { "Statistics require finite observations" }
            if (values.isEmpty()) return OtariaDescriptiveStatistics(0, null, null, null, null, null, null)
            val sorted = values.sorted()
            var mean = 0.0
            var squaredDeviations = 0.0
            values.forEachIndexed { index, value ->
                val delta = value - mean
                mean += delta / (index + 1)
                squaredDeviations += delta * (value - mean)
            }

            val middle = sorted.size / 2
            val median = if (sorted.size % 2 == 0) sorted[middle - 1] / 2 + sorted[middle] / 2 else sorted[middle]
            val variance = (squaredDeviations / values.size).coerceAtLeast(0.0)
            return OtariaDescriptiveStatistics(
                values.size, sorted.first(), sorted.last(), mean, median, variance, sqrt(variance),
            )
        }
    }
}

@Serializable
data class OtariaDeckOutLossSummary(
    val matchId: String,
    val playerId: String,
    val seatIndex: Int,
    val controllerType: OtariaSeatControllerType,
    val campaignProfile: OtariaCampaignProfile?,
    val turnNumber: Int,
    val reserveCount: Int,
)

@Serializable
data class OtariaDeckOutStatistics(
    val count: Int,
    val averageReserveCount: Double?,
    val minReserveCount: Int?,
    val maxReserveCount: Int?,
    val zeroReserveCount: Int,
    val nonZeroReserveCount: Int,
    val lossesByProfile: Map<String, Int>,
    val lossesByController: Map<String, Int>,
)

@Serializable
data class OtariaStatisticalCohort(
    val turnsPerMatch: OtariaDescriptiveStatistics,
    val actionsPerMatch: OtariaDescriptiveStatistics,
    val actionsPerTurn: OtariaDescriptiveStatistics,
    val meanActionsPerTurnPerMatch: OtariaDescriptiveStatistics,
)

@Serializable
data class OtariaBatchSummary(
    val schemaVersion: Int = 1,
    val batchId: String,
    val jsonlFile: String,
    val matches: Int,
    val playerCount: Int? = null,
    val completedMatches: Int,
    val botVictories: Int,
    val draws: Int,
    val otherCompletedOutcomes: Int,
    val failedMatches: Int,
    val truncatedMatches: Int,
    val botVictoryRate: Double,
    val winsByBot: Map<String, Int>,
    val outcomesByReason: Map<String, Int>,
    val decisionsByType: Map<String, Int>,
    val deathsByCategory: Map<String, Int> = emptyMap(),
    val actionsByType: Map<String, Int> = emptyMap(),
    val resourceChangesByField: Map<String, Int> = emptyMap(),
    val winsByProfile: Map<String, Int> = emptyMap(),
    val appearancesByProfile: Map<String, Int> = emptyMap(),
    val matchCountsByProfileComposition: Map<String, Int> = emptyMap(),
    val winsByProfileComposition: Map<String, Map<String, Int>> = emptyMap(),
    val campaignActionsByProfile: Map<String, Map<String, Int>> = emptyMap(),
    val winsByStartingLocation: Map<String, Int> = emptyMap(),
    val appearancesByStartingLocation: Map<String, Int> = emptyMap(),
    val winsByBooster: Map<String, Int> = emptyMap(),
    val appearancesByBooster: Map<String, Int> = emptyMap(),
    val deckOutStatistics: OtariaDeckOutStatistics =
        OtariaDeckOutStatistics(0, null, null, null, 0, 0, emptyMap(), emptyMap()),
    val deckOutLosses: List<OtariaDeckOutLossSummary> = emptyList(),
    val victoriesByReason: Map<String, Int> = emptyMap(),
    val allMatches: OtariaStatisticalCohort,
    val victoriousMatches: OtariaStatisticalCohort,
    val startedAt: String? = null,
    val finishedAt: String? = null,
    val durationSeconds: Long? = null,
)

/** Keeps numeric observations for exact medians, never whole match logs or game states. */
internal class OtariaBatchStatistics(private val batchId: String, private val jsonlFile: String) {
    private class Cohort {
        val turns = mutableListOf<Double>()
        val actions = mutableListOf<Double>()
        val actionsPerTurn = mutableListOf<Double>()
        val matchMeans = mutableListOf<Double>()

        fun add(log: OtariaMatchLog) {
            turns.add(log.outcome.totalTurns.toDouble())
            actions.add(log.outcome.totalActions.toDouble())
            actionsPerTurn.addAll(log.turns.map { it.steps.size.toDouble() })
            if (log.turns.isNotEmpty()) {
                matchMeans.add(log.outcome.totalActions.toDouble() / log.turns.size)
            }
        }

        fun summarize() = OtariaStatisticalCohort(
            OtariaDescriptiveStatistics.of(turns),
            OtariaDescriptiveStatistics.of(actions),
            OtariaDescriptiveStatistics.of(actionsPerTurn),
            OtariaDescriptiveStatistics.of(matchMeans),
        )
    }

    private val all = Cohort()
    private val victorious = Cohort()
    private val statuses = mutableMapOf<String, Int>()
    private val wins = sortedMapOf<String, Int>()
    private val reasons = sortedMapOf<String, Int>()
    private val decisions = sortedMapOf<String, Int>()
    private val deaths = sortedMapOf<String, Int>()
    private val actions = sortedMapOf<String, Int>()
    private val resourceChanges = sortedMapOf<String, Int>()
    private val winsByProfile = sortedMapOf<String, Int>()
    private val appearancesByProfile = sortedMapOf<String, Int>()
    private val compositions = sortedMapOf<String, Int>()
    private val winsByProfileComposition = sortedMapOf<String, MutableMap<String, Int>>()
    private val campaignActionsByProfile = sortedMapOf<String, MutableMap<String, Int>>()
    private val winsByStartingLocation = sortedMapOf<String, Int>()
    private val appearancesByStartingLocation = sortedMapOf<String, Int>()
    private val winsByBooster = sortedMapOf<String, Int>()
    private val appearancesByBooster = sortedMapOf<String, Int>()
    private val deckOutLosses = mutableListOf<OtariaDeckOutLossSummary>()
    private val deckOutLossesByProfile = sortedMapOf<String, Int>()
    private val deckOutLossesByController = sortedMapOf<String, Int>()
    private val victoriesByReason = sortedMapOf<String, Int>()
    private var playerCount: Int? = null
    private var draws = 0
    private var otherCompleted = 0

    fun add(log: OtariaMatchLog) {
        val outcome = log.outcome
        require(outcome.status in setOf("COMPLETED", "FAILED", "TRUNCATED")) {
            "Unknown simulation status: ${outcome.status}"
        }
        require(outcome.totalTurns == log.turns.size &&
            outcome.totalActions.toLong() == log.turns.sumOf { it.steps.size.toLong() }) {
            "Match totals disagree with recorded telemetry: ${log.metadata.matchId}"
        }
        playerCount = log.metadata.playerCount
        all.add(log)
        statuses[outcome.status] = (statuses[outcome.status] ?: 0) + 1
        val reason = "${outcome.status}: ${outcome.reason}"
        reasons[reason] = (reasons[reason] ?: 0) + 1
        val composition = log.metadata.seats
            .map { it.campaignProfile.name }
            .sorted()
            .joinToString("+")
        if (composition.isNotBlank()) {
            compositions[composition] = (compositions[composition] ?: 0) + 1
        }
        log.metadata.seats.forEach { seat ->
            val profile = seat.campaignProfile.name
            appearancesByProfile[profile] = (appearancesByProfile[profile] ?: 0) + 1
            winsByProfile.putIfAbsent(profile, 0)
            val location = seat.startingLocation.name
            val booster = seat.boosterId ?: "CUSTOM"
            appearancesByStartingLocation[location] = (appearancesByStartingLocation[location] ?: 0) + 1
            appearancesByBooster[booster] = (appearancesByBooster[booster] ?: 0) + 1
            winsByStartingLocation.putIfAbsent(location, 0)
            winsByBooster.putIfAbsent(booster, 0)
        }
        log.metadata.seats.forEach { wins.putIfAbsent(it.playerId.value, 0) }
        if (outcome.status == "COMPLETED") {
            when {
                outcome.winnerId == null -> draws++
                log.failure == null && log.metadata.seats.any { it.playerId == outcome.winnerId } -> {
                    val winner = outcome.winnerId.value
                    wins[winner] = wins.getValue(winner) + 1
                    log.metadata.seats.firstOrNull { it.playerId == outcome.winnerId }?.campaignProfile?.let {
                        val profile = it.name
                        winsByProfile[profile] = (winsByProfile[profile] ?: 0) + 1
                        val profileWins = winsByProfileComposition.getOrPut(composition) { sortedMapOf() }
                        profileWins[profile] = (profileWins[profile] ?: 0) + 1
                    }
                    log.metadata.seats.firstOrNull { it.playerId == outcome.winnerId }?.let { seat ->
                        val location = seat.startingLocation.name
                        val booster = seat.boosterId ?: "CUSTOM"
                        winsByStartingLocation[location] = (winsByStartingLocation[location] ?: 0) + 1
                        winsByBooster[booster] = (winsByBooster[booster] ?: 0) + 1
                    }
                    victoriesByReason[outcome.reason] =
                        (victoriesByReason[outcome.reason] ?: 0) + 1
                    victorious.add(log)
                }
                else -> otherCompleted++
            }
        }
        log.turns.forEach { turn ->
            turn.chosenActions.forEach { choice ->
                val profile = turn.campaignProfiles[choice.playerId]
                    ?: log.metadata.seats.firstOrNull { it.playerId == choice.playerId }?.campaignProfile
                if (profile != null) {
                    val counts = campaignActionsByProfile.getOrPut(profile.name) { sortedMapOf() }
                    val action = choice.action.name
                    counts[action] = (counts[action] ?: 0) + 1
                }
            }
            turn.steps.forEach { step ->
                step.decisions.forEach { decisions[it.type] = (decisions[it.type] ?: 0) + 1 }
                val actionName = step.action::class.simpleName ?: step.action.javaClass.simpleName
                actions[actionName] = (actions[actionName] ?: 0) + 1
                step.changes.forEach { change ->
                    if (change.before.librarySize != change.after.librarySize) resourceChanges["library"] =
                        (resourceChanges["library"] ?: 0) + 1
                    if (change.before.handSize != change.after.handSize) resourceChanges["hand"] =
                        (resourceChanges["hand"] ?: 0) + 1
                    if (change.before.reserveCount != change.after.reserveCount) resourceChanges["reserve"] =
                        (resourceChanges["reserve"] ?: 0) + 1
                    if (change.before.life != change.after.life) resourceChanges["life"] =
                        (resourceChanges["life"] ?: 0) + 1
                    if (change.before.position != change.after.position) resourceChanges["position"] =
                        (resourceChanges["position"] ?: 0) + 1
                    if (change.before.treasureTokens != change.after.treasureTokens) resourceChanges["treasure"] =
                        (resourceChanges["treasure"] ?: 0) + 1
                    if (change.before.active != change.after.active) resourceChanges["active"] =
                        (resourceChanges["active"] ?: 0) + 1
                }
            }
        }
        log.deaths.forEach { death ->
            deaths[death.category.name] = (deaths[death.category.name] ?: 0) + 1
        }
        log.deckOutLosses.forEach { loss ->
            val profile = loss.campaignProfile?.name ?: "UNKNOWN"
            val controller = loss.controllerType.name
            deckOutLossesByProfile[profile] =
                (deckOutLossesByProfile[profile] ?: 0) + 1
            deckOutLossesByController[controller] =
                (deckOutLossesByController[controller] ?: 0) + 1
            deckOutLosses.add(
                OtariaDeckOutLossSummary(
                    loss.matchId, loss.playerId.value, loss.seatIndex, loss.controllerType,
                    loss.campaignProfile, loss.turnNumber, loss.reserveCount,
                ),
            )
        }
    }

    fun summarize(
        startedAt: String? = null,
        finishedAt: String? = null,
        durationSeconds: Long? = null,
    ): OtariaBatchSummary {
        val matches = all.turns.size
        val victories = victorious.turns.size
        val reserveCounts = deckOutLosses.map { it.reserveCount }
        val deckOutStatistics = OtariaDeckOutStatistics(
            count = reserveCounts.size,
            averageReserveCount = if (reserveCounts.isEmpty()) null
                else reserveCounts.average(),
            minReserveCount = reserveCounts.minOrNull(),
            maxReserveCount = reserveCounts.maxOrNull(),
            zeroReserveCount = reserveCounts.count { it == 0 },
            nonZeroReserveCount = reserveCounts.count { it != 0 },
            lossesByProfile = deckOutLossesByProfile.toMap(),
            lossesByController = deckOutLossesByController.toMap(),
        )
        return OtariaBatchSummary(
            batchId = batchId, jsonlFile = jsonlFile, matches = matches,
            playerCount = playerCount,
            completedMatches = statuses["COMPLETED"] ?: 0, botVictories = victories,
            draws = draws, otherCompletedOutcomes = otherCompleted,
            failedMatches = statuses["FAILED"] ?: 0, truncatedMatches = statuses["TRUNCATED"] ?: 0,
            botVictoryRate = if (matches == 0) 0.0 else victories.toDouble() / matches,
            winsByBot = wins.toMap(), outcomesByReason = reasons.toMap(), decisionsByType = decisions.toMap(),
            deathsByCategory = deaths.toMap(), actionsByType = actions.toMap(),
            resourceChangesByField = resourceChanges.toMap(),
            winsByProfile = winsByProfile.toMap(),
            appearancesByProfile = appearancesByProfile.toMap(),
            matchCountsByProfileComposition = compositions.toMap(),
            winsByProfileComposition = winsByProfileComposition.mapValues { it.value.toMap() },
            campaignActionsByProfile = campaignActionsByProfile.mapValues { it.value.toMap() },
            winsByStartingLocation = winsByStartingLocation.toMap(),
            appearancesByStartingLocation = appearancesByStartingLocation.toMap(),
            winsByBooster = winsByBooster.toMap(),
            appearancesByBooster = appearancesByBooster.toMap(),
            deckOutStatistics = deckOutStatistics,
            deckOutLosses = deckOutLosses.toList(),
            victoriesByReason = victoriesByReason.toMap(),
            allMatches = all.summarize(), victoriousMatches = victorious.summarize(),
            startedAt = startedAt, finishedAt = finishedAt, durationSeconds = durationSeconds,
        )
    }
}
