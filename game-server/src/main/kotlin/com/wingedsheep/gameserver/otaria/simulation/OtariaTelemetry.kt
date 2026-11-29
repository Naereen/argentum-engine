package com.wingedsheep.gameserver.otaria.simulation

import com.wingedsheep.engine.core.*
import com.wingedsheep.engine.otaria.*
import com.wingedsheep.engine.state.GameState
import com.wingedsheep.engine.state.components.identity.LifeTotalComponent
import com.wingedsheep.sdk.core.Zone
import com.wingedsheep.sdk.model.EntityId
import kotlinx.serialization.Serializable

@Serializable
data class OtariaResourceSnapshot(
    val librarySize: Int,
    val handSize: Int,
    val reserveCount: Int,
    val life: Int?,
    val treasureTokens: Map<OtariaTreasureToken, Int>,
    val position: OtariaPosition,
    val active: Boolean,
)

@Serializable
data class OtariaResourceChange(
    val playerId: EntityId,
    val before: OtariaResourceSnapshot,
    val after: OtariaResourceSnapshot,
)

@Serializable
data class OtariaDecisionPoint(
    val type: String,
    val playerId: EntityId,
    val detail: String? = null,
    val treasure: OtariaDiscoveredTreasure? = null,
    val retreat: OtariaRetreatPlan? = null,
)

@Serializable
data class OtariaActionTelemetry(
    val sequence: Int,
    val actorId: EntityId,
    val action: GameAction,
    val nextTurnNumber: Int,
    val changes: List<OtariaResourceChange>,
    val decisions: List<OtariaDecisionPoint>,
)

@Serializable
data class OtariaChosenAction(val playerId: EntityId, val action: OtariaTurnAction)

@Serializable
data class OtariaTurnTelemetry(
    val turnNumber: Int,
    val activePlayerId: EntityId,
    val chosenActions: List<OtariaChosenAction>,
    val steps: List<OtariaActionTelemetry>,
    val campaignProfiles: Map<EntityId, OtariaCampaignProfile> = emptyMap(),
)

@Serializable
data class OtariaInitialSeat(
    val playerId: EntityId,
    val boosterId: String?,
    val cards: List<String>,
    val startingLands: List<String>,
    val deckKind: String,
    val startingLandSource: String,
    val startingLocation: OtariaLocation,
    val position: OtariaPosition,
    val ai: OtariaSimulationAi,
    val resolvedProfileId: String,
    val campaignProfile: OtariaCampaignProfile = OtariaCampaignProfile.EXPLORATORY,
    val controllerType: OtariaSeatControllerType = OtariaSeatControllerType.AI,
)

@Serializable
data class OtariaSimulationMetadata(
    val matchId: String,
    val timestamp: String,
    val seed: Long,
    val playerCount: Int,
    val mapSeed: Long = seed,
    val mapLayout: String = "otaria-v0.4",
    val mapTiles: List<OtariaMapTile>,
    val seats: List<OtariaInitialSeat>,
    val maxTurns: Int,
    val maxActions: Int,
    val timeoutMinutes: Int,
)

@Serializable
data class OtariaMapTile(val position: OtariaPosition, val color: String, val location: OtariaLocation?)

@Serializable
data class OtariaSimulationOutcome(
    val status: String,
    val winnerId: EntityId? = null,
    val totalTurns: Int,
    val totalActions: Int,
    val reason: String,
)

@Serializable
enum class OtariaDeathCategory {
    ANOTHER_PLAYER,
    SELF_INFLICTED_EFFECT,
    RANDOM_ENCOUNTER,
    ENCOUNTER_CREATURE,
    BOSS,
    OTHER_GAME_MECHANIC,
    UNKNOWN,
}

@Serializable
data class OtariaDeathReason(
    val playerId: EntityId,
    val category: OtariaDeathCategory,
    val lifeChangeReason: LifeChangeReason?,
    val damageAmount: Int? = null,
    val damageSourceId: EntityId? = null,
    val damageSourceName: String? = null,
    val sourcePlayerId: EntityId? = null,
    val encounterCardName: String? = null,
    val detail: String,
)

@Serializable
enum class OtariaSeatControllerType {
    AI,
    HUMAN,
}

@Serializable
data class OtariaDeckOutLoss(
    val matchId: String,
    val playerId: EntityId,
    val seatIndex: Int,
    val controllerType: OtariaSeatControllerType,
    val campaignProfile: OtariaCampaignProfile?,
    val turnNumber: Int,
    val reserveCount: Int,
)

@Serializable
data class OtariaSimulationFailure(
    val type: String,
    val message: String,
    val stackTrace: String,
    val attemptedAction: GameAction?,
    val turnNumber: Int?,
    val step: String?,
    val priorityPlayerId: EntityId?,
    val pendingDecision: String?,
    val activePlayerId: EntityId? = null,
    val players: Map<EntityId, OtariaResourceSnapshot> = emptyMap(),
)

@Serializable
data class OtariaMatchLog(
    val schemaVersion: Int = 4,
    val metadata: OtariaSimulationMetadata,
    val requestedSetup: OtariaSimulationConfig,
    val turns: List<OtariaTurnTelemetry>,
    val finalPlayers: Map<EntityId, OtariaResourceSnapshot>,
    val outcome: OtariaSimulationOutcome,
    val failure: OtariaSimulationFailure? = null,
    val deaths: List<OtariaDeathReason> = emptyList(),
    val deckOutLosses: List<OtariaDeckOutLoss> = emptyList(),
)

internal fun snapshots(state: GameState): Map<EntityId, OtariaResourceSnapshot> =
    state.otaria?.players.orEmpty().mapValues { (id, player) ->
        OtariaResourceSnapshot(
            state.getZone(id, Zone.LIBRARY).size,
            state.getZone(id, Zone.HAND).size,
            player.reserve.size,
            state.getEntity(id)?.get<LifeTotalComponent>()?.life,
            player.treasureTokens.toMap(),
            player.position,
            id in state.activePlayers,
        )
    }

internal class OtariaTelemetry(private val matchId: String = "unknown") {
    private val turns = linkedMapOf<Pair<Int, EntityId>, MutableList<OtariaActionTelemetry>>()
    private val choices = mutableMapOf<Pair<Int, EntityId>, MutableList<OtariaChosenAction>>()
    private val deaths = mutableListOf<OtariaDeathReason>()
    private val deckOutLosses = mutableListOf<OtariaDeckOutLoss>()
    private val campaignProfiles = mutableMapOf<EntityId, OtariaCampaignProfile>()
    private val seatIndexes = mutableMapOf<EntityId, Int>()
    private val controllerTypes = mutableMapOf<EntityId, OtariaSeatControllerType>()
    var end: GameEndedEvent? = null
        private set
    var actionCount: Int = 0
        private set

    fun recordSeats(seats: List<OtariaInitialSeat>) {
        seats.forEachIndexed { index, seat ->
            seatIndexes[seat.playerId] = index + 1
            controllerTypes[seat.playerId] = seat.controllerType
        }
    }

    fun record(before: GameState, result: ExecutionResult, action: GameAction) {
        before.otaria?.campaignProfiles?.let { campaignProfiles.putAll(it) }
        result.state.otaria?.campaignProfiles?.let { campaignProfiles.putAll(it) }
        val active = requireNotNull(before.activePlayerId) { "Otaria has no active player" }
        val key = before.turnNumber to active
        val old = snapshots(before)
        val new = snapshots(result.state)
        val decisions = decisionPoints(result.events).toMutableList()
        result.events.filterIsInstance<OtariaTurnActionChosenEvent>().forEach {
            choices.getOrPut(key) { mutableListOf() }.add(OtariaChosenAction(it.playerId, it.action))
        }
        // This records an observed low-library preparation, not an assertion about the bot's intent.
        result.events.filterIsInstance<OtariaPreparedEvent>().forEach {
            if (old.getValue(it.playerId).librarySize <= 4 && it.cardIds.isNotEmpty()) {
                decisions.add(OtariaDecisionPoint("EMERGENCY_DECK_OUT_PREPARATION", it.playerId))
            }
        }
        result.events.filterIsInstance<PlayerLostEvent>()
            .filter { it.reason == GameEndReason.LIFE_ZERO }
            .forEach { lost -> deaths.add(deathReason(before, result.state, result.events, lost.playerId)) }
        result.events.filterIsInstance<PlayerLostEvent>()
            .filter { it.reason == GameEndReason.DECK_EMPTY }
            .forEach { lost ->
                deckOutLosses.add(
                    OtariaDeckOutLoss(
                        matchId = matchId,
                        playerId = lost.playerId,
                        seatIndex = seatIndexes[lost.playerId]
                            ?: campaignProfiles.keys.indexOf(lost.playerId).takeIf { it >= 0 }?.plus(1)
                            ?: 0,
                        controllerType = controllerTypes[lost.playerId] ?: OtariaSeatControllerType.AI,
                        campaignProfile = campaignProfiles[lost.playerId],
                        turnNumber = result.state.turnNumber,
                        reserveCount = result.state.otaria?.players?.get(lost.playerId)?.reserve?.size ?: 0,
                    ),
                )
            }
        result.events.filterIsInstance<GameEndedEvent>().lastOrNull()?.let { end = it }
        actionCount++
        turns.getOrPut(key) { mutableListOf() }.add(
            OtariaActionTelemetry(
                actionCount, action.playerId, action, result.state.turnNumber,
                old.mapNotNull { (id, value) ->
                    new[id]?.let { after -> OtariaResourceChange(id, value, after) }
                },
                decisions,
            ),
        )
    }

    fun finish(): List<OtariaTurnTelemetry> = turns.map { (key, steps) ->
        OtariaTurnTelemetry(
            key.first, key.second, choices[key].orEmpty().toList(), steps.toList(),
            campaignProfiles.toMap(),
        )
    }

    fun recordedDeaths(): List<OtariaDeathReason> = deaths.toList()
    fun recordedDeckOutLosses(): List<OtariaDeckOutLoss> = deckOutLosses.toList()
}

internal fun deathReason(
    before: GameState,
    after: GameState,
    events: List<GameEvent>,
    playerId: EntityId,
): OtariaDeathReason {
    val damage = events.filterIsInstance<DamageDealtEvent>()
        .lastOrNull { it.targetId == playerId }
    val lifeChange = events.filterIsInstance<LifeChangedEvent>()
        .lastOrNull { it.playerId == playerId && it.newLife <= 0 }
        ?: events.filterIsInstance<LifeChangedEvent>().lastOrNull { it.playerId == playerId }

    val exploration = events.filterIsInstance<OtariaExplorationStartedEvent>()
        .lastOrNull { it.explorerId == playerId }
    val encounter = events.filterIsInstance<OtariaEncounterStartedEvent>()
        .lastOrNull { it.explorerId == playerId }

    if (damage != null) {
        val encounterState = after.otaria?.encounters?.values
            ?.firstOrNull { encounterState ->
                damage.sourceId == encounterState.primaryId ||
                    damage.sourceId != null &&
                    encounterState.members.any { it.entityId == damage.sourceId }
            }
        if (encounterState != null) {
            val kind = encounterState.pileCard?.kind
            val cardName = encounterState.pileCard?.name
            val category = if (kind == OtariaCardKind.BOSS) OtariaDeathCategory.BOSS
                else OtariaDeathCategory.ENCOUNTER_CREATURE
            return OtariaDeathReason(
                playerId, category, lifeChange?.reason,
                damage.amount, damage.sourceId, damage.sourceName,
                null,
                cardName,
                "Player life reached zero from damage by ${if (kind == OtariaCardKind.BOSS) "a boss" else "a regular encounter creature"}",
            )
        }

        val sourcePlayerId = damage.sourceId?.let { sourceId ->
            after.projectedState.getController(sourceId)
                ?: before.projectedState.getController(sourceId)
        }
        val category = when {
            sourcePlayerId != null && sourcePlayerId != playerId -> OtariaDeathCategory.ANOTHER_PLAYER
            sourcePlayerId == playerId -> OtariaDeathCategory.SELF_INFLICTED_EFFECT
            else -> OtariaDeathCategory.OTHER_GAME_MECHANIC
        }
        return OtariaDeathReason(
            playerId, category, lifeChange?.reason ?: LifeChangeReason.DAMAGE,
            damage.amount, damage.sourceId, damage.sourceName, sourcePlayerId,
            detail = if (category == OtariaDeathCategory.ANOTHER_PLAYER)
                "Player life reached zero from damage by another player"
            else if (category == OtariaDeathCategory.SELF_INFLICTED_EFFECT)
                "Player life reached zero from a self-inflicted damage effect"
            else "Player life reached zero from another game mechanic",
        )
    }

    if (encounter != null) {
        val encounterState = after.otaria?.encounters?.get(encounter.actorId)
        val kind = encounterState?.pileCard?.kind
        val cardName = encounterState?.pileCard?.name
        val category = if (kind == OtariaCardKind.BOSS) OtariaDeathCategory.BOSS
            else OtariaDeathCategory.ENCOUNTER_CREATURE
        return OtariaDeathReason(
            playerId, category, lifeChange?.reason, encounterCardName = cardName,
            detail = "Player life reached zero during ${if (kind == OtariaCardKind.BOSS) "a boss" else "a regular encounter"}",
        )
    }

    if (exploration != null) {
        val category = if (exploration.card.kind == OtariaCardKind.BOSS) OtariaDeathCategory.BOSS
            else if (exploration.card.kind == OtariaCardKind.CREATURE) OtariaDeathCategory.RANDOM_ENCOUNTER
            else OtariaDeathCategory.RANDOM_ENCOUNTER
        return OtariaDeathReason(
            playerId, category, lifeChange?.reason,
            encounterCardName = exploration.card.name,
            detail = "Player life reached zero during a random encounter",
        )
    }

    val category = when (lifeChange?.reason) {
        LifeChangeReason.PAYMENT, LifeChangeReason.LIFE_LOSS -> OtariaDeathCategory.SELF_INFLICTED_EFFECT
        LifeChangeReason.DAMAGE -> OtariaDeathCategory.OTHER_GAME_MECHANIC
        LifeChangeReason.RADIATION -> OtariaDeathCategory.OTHER_GAME_MECHANIC
        else -> OtariaDeathCategory.UNKNOWN
    }
    return OtariaDeathReason(
        playerId, category, lifeChange?.reason,
        detail = "Player life reached zero; no more specific damage source was recorded",
    )
}

internal fun decisionPoints(events: List<GameEvent>): List<OtariaDecisionPoint> = events.mapNotNull {
    when (it) {
        is OtariaDiscoveryTreasureResolvedEvent -> if (it.treasure == null) null else OtariaDecisionPoint(
            if ((it.treasure as? OtariaDiscoveredTreasure.Card)?.name == OtariaSetup.MIRARI)
                "MIRARI_DISCOVERED" else "TREASURE_ACQUIRED",
            it.explorerId, treasure = it.treasure,
        )
        is OtariaRetreatDeterminedEvent -> OtariaDecisionPoint("RETREAT_INVOKED", it.playerId, retreat = it.plan)
        is OtariaCardSkippedEvent -> OtariaDecisionPoint("UNSUPPORTED_CARD_SKIPPED", it.explorerId, it.cardName)
        is OtariaExplorationStartedEvent -> OtariaDecisionPoint("EXPLORATION", it.explorerId, it.card.name)
        is OtariaEncounterStartedEvent -> OtariaDecisionPoint("ENCOUNTER_STARTED", it.explorerId, it.actorId.value)
        is OtariaCreatureCapturedEvent -> OtariaDecisionPoint("CREATURE_CAPTURED", it.playerId, it.cardId.value)
        is PlayerLostEvent -> OtariaDecisionPoint("PLAYER_ELIMINATED", it.playerId, it.reason.name)
        else -> null
    }
}
