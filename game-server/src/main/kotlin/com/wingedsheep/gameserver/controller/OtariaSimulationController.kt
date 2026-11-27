package com.wingedsheep.gameserver.controller

import com.wingedsheep.gameserver.otaria.simulation.OtariaSimulationResultsService
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RestController

@RestController
@RequestMapping("/api/dev/otaria")
@ConditionalOnProperty(name = ["game.dev-endpoints.enabled"], havingValue = "true")
class OtariaSimulationController {
    private val simulations = OtariaSimulationResultsService()

    @GetMapping("/simulations")
    fun simulations() = simulations.batches()

    @GetMapping("/simulations/{batchId}/matches")
    fun simulationMatches(@PathVariable batchId: String) = simulations.matches(batchId)

    @GetMapping("/simulations/{batchId}/matches/{matchId}")
    fun simulationMatch(
        @PathVariable batchId: String,
        @PathVariable matchId: String,
    ) = simulations.match(batchId, matchId)
}
