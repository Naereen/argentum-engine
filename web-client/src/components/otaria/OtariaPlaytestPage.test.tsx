import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { Color } from '@/types'
import {
  MatchTimeline, OtariaPlaytestContents, OtariaSimulationPage, OtariaSimulationResults,
  formatSimulationPercent, readOtariaResponse, simulationLegacyAnalytics,
  simulationPerformanceData, type OtariaPlaytestOptions,
} from './OtariaPlaytestPage'
import { I18nextProvider } from 'react-i18next'
import i18n from '@/i18n'
import type { ReactNode } from 'react'

vi.mock('@/components/admin/DevPage', () => ({
  DevPage: ({ title, children }: { title: ReactNode, children: ReactNode }) =>
    <section><h1>{title}</h1>{children}</section>,
}))
vi.mock('@/components/ui/PageShell', () => ({ pageStyles: {} }))

const options: OtariaPlaytestOptions = {
  aiEnabled: true,
  decks: [
    { id: 'J22:Elves (1)', setCode: 'J22', theme: 'Elves', color: Color.GREEN,
      cards: { Forest: 7, 'Llanowar Elves': 1 }, startingLands: ['Forest', 'Forest'], startingLandSource: 'DECK' },
    { id: "J22:Urza's", setCode: 'J22', theme: "Urza's", color: 'OTHER',
      cards: { 'Karn Liberated': 1 }, startingLands: ['Wastes', 'Wastes'], startingLandSource: 'SEPARATE_STOCK' },
    { id: 'J25:Chaos', setCode: 'J25', theme: 'Chaos', color: 'OTHER',
      cards: { 'Averna, the Chaos Bloom': 1 }, startingLands: ['Forest', 'Island'], startingLandSource: 'DECK' },
  ],
  limitations: ['experimental-playtest'],
  missingCards: ['Missing creature'],
}

function render(overrides: Partial<Parameters<typeof OtariaPlaytestContents>[0]> = {}) {
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}><MemoryRouter><OtariaPlaytestContents
    options={options} name="Explorer" onName={() => {}} opponents={2} onOpponents={() => {}}
    hostSeat={overrides.hostSeat ?? 0} onHostSeat={overrides.onHostSeat ?? (() => {})}
    color={Color.GREEN} onColor={() => {}} starting={false} onStart={() => {}} {...overrides}
    boosterId={overrides.boosterId ?? 'J22:Elves (1)'} onBoosterId={overrides.onBoosterId ?? (() => {})}
    fullAi={overrides.fullAi ?? false} onFullAi={overrides.onFullAi ?? (() => {})}
    aiThinkingDelayMs={overrides.aiThinkingDelayMs ?? 100}
    onAiThinkingDelayMs={overrides.onAiThinkingDelayMs ?? (() => {})}
    online={overrides.online ?? false} onOnline={overrides.onOnline ?? (() => {})}
    lobby={overrides.lobby ?? null} invitePreview={overrides.invitePreview ?? null}
    inviteUrl={overrides.inviteUrl ?? null} inviteSeat={overrides.inviteSeat ?? null}
    onInviteSeat={overrides.onInviteSeat ?? (() => {})} onJoinLobby={overrides.onJoinLobby ?? (() => {})}
    onReady={overrides.onReady ?? (() => {})} onStartLobby={overrides.onStartLobby ?? (() => {})}
    campaignProfiles={{}}
    onCampaignProfile={() => {}}
    onLobbyCampaignProfile={() => {}}
  /></MemoryRouter></I18nextProvider>)
}

describe('Otaria playtest launch panel', () => {
  it.each([
    [100.0000000000001, '100%'],
    [33.3333333333, '33.33%'],
    [12.345, '12.34%'],
  ])('formats percentage labels with at most two decimals: %s', (value, expected) => {
    expect(formatSimulationPercent(value).replace(',', '.')).toBe(expected)
  })

  it('ranks setup observations by sample size and preserves wins and rates', () => {
    expect(simulationPerformanceData(
      { ALPHA: 2, BETA: 5 },
      { ALPHA: 4, BETA: 10, GAMMA: 2 },
      2,
    )).toEqual([
      { name: 'BETA', wins: 5, appearances: 10, winRate: 50 },
      { name: 'ALPHA', wins: 2, appearances: 4, winRate: 50 },
    ])
  })

  it('derives strategy analytics from old match logs when summary fields are absent', () => {
    const analytics = simulationLegacyAnalytics([{
      matchId: 'old-1', timestamp: '2026-11-01', seed: 1, playerCount: 2,
      status: 'COMPLETED', winnerId: 'ai-1', totalTurns: 20, totalActions: 200,
      reason: 'LIFE_ZERO', failureType: null, totalResourceChanges: 30,
      seats: [
        { playerId: 'ai-1', campaignProfile: 'AGGRESSIVE', startingLocation: 'CABAL_CITY', boosterId: 'J22:Elves' },
        { playerId: 'ai-2', campaignProfile: 'DEFENSIVE', startingLocation: 'KROSA', boosterId: null },
      ],
      campaignActionsByProfile: {
        AGGRESSIVE: { MOVE: 3, COMBAT: 1 },
        DEFENSIVE: { PREPARE: 4 },
      },
    }])
    expect(analytics.winsByProfile).toEqual({ AGGRESSIVE: 1 })
    expect(analytics.appearancesByStartingLocation).toEqual({ CABAL_CITY: 1, KROSA: 1 })
    expect(analytics.appearancesByBooster).toEqual({ 'J22:Elves': 1, CUSTOM: 1 })
    expect(analytics.matchCountsByProfileComposition).toEqual({ 'AGGRESSIVE+DEFENSIVE': 1 })
    expect(analytics.winsByProfileComposition).toEqual({
      'AGGRESSIVE+DEFENSIVE': { AGGRESSIVE: 1 },
    })
    expect(analytics.campaignActionsByProfile.DEFENSIVE).toEqual({ PREPARE: 4 })
  })

  it('renders the dedicated simulation-results LAB page', () => {
    const html = renderToStaticMarkup(<I18nextProvider i18n={i18n}><MemoryRouter><OtariaSimulationPage /></MemoryRouter></I18nextProvider>)
    expect(html).toContain('Simulation results')
    expect(html).not.toContain('Set out for Otaria')
  })

  it('shows loading instead of a blank simulation LAB while the API loads', () => {
    const html = renderToStaticMarkup(<I18nextProvider i18n={i18n}><MemoryRouter><OtariaSimulationResults /></MemoryRouter></I18nextProvider>)
    expect(html).toContain('Loading simulation batches')
  })

  it('renders a readable match timeline with turn and action details', () => {
    const match = {
      metadata: {
        matchId: 'match-7', timestamp: '2026-11-27T22:00:00Z', seed: 2, playerCount: 3,
        seats: [
          { playerId: 'otaria-ai-1', resolvedProfileId: 'live', startingLocation: 'CABAL_CITY' },
          { playerId: 'otaria-ai-2', resolvedProfileId: 'live', startingLocation: 'URZA' },
          { playerId: 'otaria-ai-3', resolvedProfileId: 'live', startingLocation: 'TAZEEM' },
        ],
      },
      turns: [{
        turnNumber: 1,
        activePlayerId: 'otaria-ai-1',
        campaignProfiles: {
          'otaria-ai-1': 'MIRARI_RUNNER',
          'otaria-ai-2': 'MIRARI_RUNNER',
          'otaria-ai-3': 'EXPLORATORY',
        } as const,
        chosenActions: [{ playerId: 'otaria-ai-1', action: { type: 'OtariaMoveAction', destination: 'Forest' } }],
        steps: [{
          sequence: 12,
          actorId: 'otaria-ai-1',
          action: { type: 'OtariaMoveAction', destination: 'Forest' },
          nextTurnNumber: 1,
          changes: [{ playerId: 'otaria-ai-1', before: { librarySize: 20, handSize: 5, reserveCount: 2, life: 15, active: true }, after: { librarySize: 19, handSize: 5, reserveCount: 2, life: 15, active: true } }],
          decisions: [{ type: 'EXPLORATION', playerId: 'otaria-ai-1', detail: 'Forest' }],
        }],
      }],
      outcome: { status: 'COMPLETED', winnerId: 'otaria-ai-1', totalTurns: 1, totalActions: 1, reason: 'LIFE_ZERO' },
      failure: null,
      deckOutLosses: [{
        matchId: 'match-7', playerId: 'otaria-ai-2', seatIndex: 2,
        controllerType: 'AI' as const, campaignProfile: 'DEFENSIVE' as const, turnNumber: 1, reserveCount: 3,
      }],
    }
    const html = renderToStaticMarkup(<I18nextProvider i18n={i18n}><MemoryRouter><MatchTimeline match={match} /></MemoryRouter></I18nextProvider>)
    expect(html).toContain('Turn')
    expect(html).toContain('Seat 1')
    expect(html).toContain('Otaria Move Action')
    expect(html).toContain('EXPLORATION')
    expect(html).toContain('Library Size')
    expect(html).toContain('EXPLORATORY')
    expect(html).toContain('Deck-out reserve losses')
    expect(html).toContain('otaria-ai-2')
    expect(html).toContain('3 reserve cards')
  })

  it('offers every supported AI table size, server decks and explicit limitations', () => {
    const html = render()
    expect(html).toContain('3 players total')
    expect(html).toContain('4 players total')
    expect(html).toContain('5 players total')
    expect(html).toContain('Start playtest vs 2 AI')
    expect(html).toContain('Experimental playtest, not a complete campaign.')
    expect(html).toContain('Missing creature')
    expect(html).toContain('Llanowar Elves')
    expect(html).toContain('Jumpstart 2022')
    expect(html).not.toContain('7 commons')
    expect(html).toContain('ms-g ms-cost')
    expect(html).toContain('Otaria map')
  })

  it('translates the Otaria playtest limitations in French', async () => {
    await i18n.changeLanguage('fr')
    try {
      const html = render({
        options: {
          ...options,
          limitations: [
            'Experimental playtest, not a complete campaign. Movement, preparation, player combat and creature/boss encounters can be tested.',
            'Encounters use initiative, individual mana, direct creature combat, captures and retreat; their left-hand manager can be human or AI.',
            'Some exploration events and supply cards are not implemented. An unsupported exploration reports an error and may leave the turn waiting; start a new playtest to continue testing.',
          ],
        },
      })
      expect(html).toContain('Partie expérimentale, pas une campagne complète.')
      expect(html).toContain('Les rencontres utilisent l&#x27;initiative')
      expect(html).toContain('Une exploration non prise en charge signale une erreur')
    } finally {
      await i18n.changeLanguage('en')
    }
  })

  describe('Otaria API responses', () => {
    it('returns a valid success response', async () => {
      await expect(readOtariaResponse(new Response('{"decks":[]}', { status: 200 }))).resolves.toEqual({ decks: [] })
    })

    it('shows the server error on a valid JSON failure', async () => {
      await expect(readOtariaResponse(new Response('{"errors":["Card not found in registry: Example"]}', { status: 400 })))
        .rejects.toThrow('Card not found in registry: Example')
    })

    it.each(['', '<html>Server error</html>', '{'])('reports HTTP status for a non-JSON failure: %s', async (body) => {
      await expect(readOtariaResponse(new Response(body, { status: 500 })))
        .rejects.toThrow('HTTP 500')
    })

    it.each(['', '<html>Not the API</html>', '{'])('reports invalid JSON for a successful response: %s', async (body) => {
      await expect(readOtariaResponse(new Response(body, { status: 200 })))
        .rejects.toThrow('empty or invalid JSON response for Otaria (HTTP 200)')
    })

    it('preserves unavailable-server guidance for an empty 404', async () => {
      await expect(readOtariaResponse(new Response(null, { status: 404 })))
        .rejects.toThrow('unavailable on this server')
    })
  })

  it('disables launch when AI is unavailable or the name is blank', () => {
    expect(render({ options: { ...options, aiEnabled: false } })).toContain('game.ai.enabled=true')
    expect(render({ options: { ...options, aiEnabled: false } })).toMatch(/disabled=""[^>]*>Start playtest/)
    expect(render({ options: { ...options, aiEnabled: false }, online: true })).not.toMatch(/disabled=""[^>]*>Create invite lobby/)
    expect(render({ name: ' ' })).toMatch(/disabled=""[^>]*>Start playtest/)
  })

  it('shows the chosen size and prevents duplicate launch while preparing', () => {
    expect(render({ opponents: 4 })).toContain('Start playtest vs 4 AI')
    expect(render({ starting: true })).toMatch(/disabled=""[^>]*>Preparing the table/)
  })

  it('offers an invite lobby with human-selected seats and AI filling vacancies', () => {
    const html = render({ online: true })
    expect(html).toContain('Online lobby')
    expect(html).toContain('Total table size')
    expect(html).toContain('Your seat')
    expect(html).toContain('Create invite lobby')
    expect(html).toContain('Jumpstart 2022')

    const lobbyHtml = render({
      lobby: {
        lobbyId: 'room-12345678', tableSize: 4,
        players: [{ seatIndex: 0, name: 'Explorer', host: true, ready: true, you: true }],
        openSeats: [1, 2, 3], aiSeatsOnStart: 3, started: false, memberToken: 'member-token',
      },
      inviteUrl: 'http://localhost/otaria?lobby=room-12345678',
    })
    expect(lobbyHtml).toContain('Seat 1')
    expect(lobbyHtml).toContain('Open — AI fills at start')
    expect(lobbyHtml).toContain('Cancel ready')
    expect(lobbyHtml).toContain('Start game')
    expect(lobbyHtml).toContain('http://localhost/otaria?lobby=room-12345678')
  })

  it('offers fast autonomous tables without a human seat', () => {
    const html = render({ fullAi: true })
    expect(html).toContain('Full AI (fast)')
    expect(html).toContain('Watch 3 AI explorers')
    expect(html).toContain('First AI explorer name')
    expect(html).toContain('Every AI independently rolls a random color category')
    expect(html).not.toContain('Theme and booster variant')
    expect(html).toContain('no input is needed')
    expect(html).toContain('Delay between AI actions:')
    expect(html).toContain('value="100"')
    expect(html).toContain('max="5000"')
    expect(render({ fullAi: true, aiThinkingDelayMs: 800 })).toContain('value="800"')
    expect(render({ fullAi: true, opponents: 4 })).toContain('Watch 5 AI explorers')
    expect(render({ fullAi: true, starting: true })).toMatch(/disabled=""[^>]*>Preparing the table/)
  })

  it('offers fully random, color-random and exact booster selection', () => {
    const random = render({ color: null, boosterId: '' })
    expect(random).toContain('Any color (random)')
    expect(random).toContain('Foundations Jumpstart')
    expect(random).toContain('Chaos - Other')
    expect(random).toContain('A surprise Jumpstart booster')
    expect(random).not.toMatch(/disabled=""[^>]*>Start playtest/)
    const green = render({ boosterId: '' })
    expect(green).toContain('Random booster - Green')
    expect(green).not.toContain('Chaos - Other')
    expect(green).not.toContain('Exactly 20 cards')
  })

  it('previews Other packs with the explicit extra-Wastes rule', () => {
    const html = render({ color: 'OTHER', boosterId: "J22:Urza's" })
    expect(html).toContain('Karn Liberated')
    expect(html).toContain('two extra Wastes start in play')
    expect(html).toContain('all 20 booster cards remain available to draw')
    expect(html).not.toContain('Llanowar Elves')
    expect(render({ color: 'OTHER', boosterId: 'J25:Chaos' })).toContain('Forest + Island')
  })

  it('rejects a stale booster from another category', () => {
    expect(render({ color: Color.BLUE })).toMatch(/disabled=""[^>]*>Start playtest/)
  })
})
