package com.wingedsheep.gameserver.otaria.simulation

import com.wingedsheep.engine.core.PassPriority
import com.wingedsheep.engine.otaria.*
import com.wingedsheep.engine.otaria.OtariaPosition
import com.wingedsheep.sdk.model.EntityId
import io.kotest.core.spec.style.FunSpec
import io.kotest.matchers.collections.shouldHaveSize
import io.kotest.matchers.shouldBe
import kotlinx.serialization.encodeToString
import java.nio.file.Files

class OtariaSimulationResultsServiceTest : FunSpec({
    test("lists batches, match summaries and full match timelines from JSONL") {
        val output = Files.createTempDirectory("otaria-results")
        val batchId = "12345678-1234-1234-1234-123456789abc"
        val player = EntityId("otaria-ai-1")
        val snapshot = OtariaResourceSnapshot(20, 5, 2, 15, emptyMap(), OtariaPosition(1, 2), true)
        val log = OtariaMatchLog(
            metadata = OtariaSimulationMetadata(
                "batch-id-match-1", "2026-11-27T21:00:00Z", 41, 3,
                mapTiles = emptyList(),
                seats = listOf(OtariaInitialSeat(
                    player, "J22:Elves", listOf("Forest"), listOf("Forest"), "JUMPSTART", "DECK",
                    OtariaLocation.CABAL_CITY, snapshot.position, OtariaSimulationAi("live"), "live",
                )),
                maxTurns = 500, maxActions = 100000, timeoutMinutes = 30,
            ),
            requestedSetup = OtariaSimulationConfig(),
            turns = listOf(OtariaTurnTelemetry(
                1, player, listOf(OtariaChosenAction(player, OtariaTurnAction.EXPLORE)),
                listOf(OtariaActionTelemetry(
                    1, player, PassPriority(player), 2,
                    listOf(OtariaResourceChange(player, snapshot, snapshot.copy(handSize = 4))),
                    emptyList(),
                )),
            )),
            finalPlayers = mapOf(player to snapshot),
            outcome = OtariaSimulationOutcome("COMPLETED", player, 1, 1, "DECK_EMPTY"),
        )
        Files.writeString(
            output.resolve("batch-$batchId.jsonl"),
            OtariaBatchRunner.json.encodeToString(log),
        )

        val service = OtariaSimulationResultsService(output)
        val batches = service.batches()
        batches.shouldHaveSize(1)
        batches.single().batchId shouldBe batchId

        val matches = service.matches(batchId)
        matches.shouldHaveSize(1)
        matches.single().matchId shouldBe "batch-id-match-1"
        matches.single().status shouldBe "COMPLETED"
        matches.single().seats.single().apply {
            playerId shouldBe "otaria-ai-1"
            campaignProfile shouldBe "EXPLORATORY"
            startingLocation shouldBe "CABAL_CITY"
            boosterId shouldBe "J22:Elves"
        }
        matches.single().campaignActionsByProfile shouldBe mapOf(
            "EXPLORATORY" to mapOf("EXPLORE" to 1),
        )

        val detail = service.match(batchId, "batch-id-match-1")
        detail.turns.shouldHaveSize(1)
        detail.turns.single().steps.shouldHaveSize(1)
    }
})
