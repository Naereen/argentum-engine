package com.wingedsheep.engine.scenarios

import com.wingedsheep.engine.core.Outcome
import com.wingedsheep.sdk.core.Step
import io.kotest.matchers.shouldBe
import com.wingedsheep.engine.support.GameTestDriver
import com.wingedsheep.engine.support.TestCards
import com.wingedsheep.mtg.sets.definitions.ody.cards.DruidsCall
import com.wingedsheep.sdk.core.Color
import com.wingedsheep.sdk.model.Deck
import io.kotest.core.spec.style.FunSpec
import io.kotest.matchers.shouldNotBe

class DruidsCallScenarioTest : FunSpec({
    test("creates Squirrels for the enchanted creature's controller when it is damaged") {
        val d = GameTestDriver()
        d.registerCards(TestCards.all + DruidsCall)
        d.initMirrorMatch(deck = Deck.of("Forest" to 40), skipMulligans = true, startingPlayer = 0)
        d.passPriorityUntil(Step.PRECOMBAT_MAIN)

        val caster = d.activePlayer!!
        val opponent = d.getOpponent(caster)
        val host = d.putCreatureOnBattlefield(opponent, "Force of Nature")
        val aura = d.putCardInHand(caster, "Druid's Call")
        d.giveMana(caster, Color.GREEN, 2)
        d.castSpell(caster, aura, listOf(host)).outcome shouldBe Outcome.Done
        d.bothPass()

        val bolt = d.putCardInHand(caster, "Lightning Bolt")
        d.giveMana(caster, Color.RED, 1)
        d.castSpell(caster, bolt, listOf(host)).outcome shouldBe Outcome.Done
        var guard = 0
        while (guard++ < 30 && d.state.stack.isNotEmpty() && !d.isPaused) d.bothPass()

        d.getCreatures(opponent).count {
            d.state.getEntity(it)?.get<com.wingedsheep.engine.state.components.identity.CardComponent>()?.name == "Squirrel Token"
        } shouldBe 3
        d.getCreatures(caster).count {
            d.state.getEntity(it)?.get<com.wingedsheep.engine.state.components.identity.CardComponent>()?.name == "Squirrel Token"
        } shouldBe 0
    }
})
