/**
 * ai-armor@0.1.7 — Comprehensive Feature Test
 *
 * Tests all core features WITHOUT real API calls:
 * - createArmor initialization
 * - Rate limiting (sliding window)
 * - Budget tracking & enforcement
 * - Model routing (aliases)
 * - Exact cache
 * - Cost estimation & tracking
 * - Logging
 * - Fallback chains
 * - Pricing registry
 */

import {
  createArmor,
  calculateCost,
  getModelPricing,
  getProvider,
  getAllModels,
} from 'ai-armor'

let passed = 0
let failed = 0

function assert(condition: boolean, name: string) {
  if (condition) {
    passed++
    console.log(`  PASS: ${name}`)
  }
  else {
    failed++
    console.error(`  FAIL: ${name}`)
  }
}

async function testCreateArmor() {
  console.log('\n--- Test: createArmor ---')
  const armor = createArmor({
    rateLimit: {
      strategy: 'sliding-window',
      rules: [{ key: 'user', limit: 5, window: '1m' }],
    },
    budget: {
      daily: 10.0,
      monthly: 100.0,
      onExceeded: 'block',
    },
    cache: {
      enabled: true,
      strategy: 'exact',
      ttl: 60,
      maxSize: 100,
    },
    routing: {
      aliases: {
        fast: 'gpt-4o-mini',
        smart: 'gpt-4o',
      },
    },
    logging: {
      enabled: true,
      include: ['model', 'tokens', 'cost', 'latency'],
    },
  })

  assert(typeof armor.checkRateLimit === 'function', 'checkRateLimit exists')
  assert(typeof armor.peekRateLimit === 'function', 'peekRateLimit exists')
  assert(typeof armor.trackCost === 'function', 'trackCost exists')
  assert(typeof armor.checkBudget === 'function', 'checkBudget exists')
  assert(typeof armor.getDailyCost === 'function', 'getDailyCost exists')
  assert(typeof armor.getMonthlyCost === 'function', 'getMonthlyCost exists')
  assert(typeof armor.resolveModel === 'function', 'resolveModel exists')
  assert(typeof armor.getCachedResponse === 'function', 'getCachedResponse exists')
  assert(typeof armor.setCachedResponse === 'function', 'setCachedResponse exists')
  assert(typeof armor.log === 'function', 'log exists')
  assert(typeof armor.getLogs === 'function', 'getLogs exists')
  assert(typeof armor.estimateCost === 'function', 'estimateCost exists')
  assert(typeof armor.getProvider === 'function', 'getProvider exists')
  assert(typeof armor.checkSafety === 'function', 'checkSafety exists')
  assert(typeof armor.executeFallback === 'function', 'executeFallback exists')

  return armor
}

async function testRateLimit() {
  console.log('\n--- Test: Rate Limiting ---')
  const armor = createArmor({
    rateLimit: {
      strategy: 'sliding-window',
      rules: [{ key: 'user', limit: 3, window: '1m' }],
    },
  })

  const ctx = { userId: 'test-user-1' }

  // First 3 requests should pass
  const r1 = await armor.checkRateLimit(ctx)
  assert(r1.allowed === true, 'request 1 allowed')
  assert(r1.remaining === 2, `request 1 remaining=2 (got ${r1.remaining})`)

  const r2 = await armor.checkRateLimit(ctx)
  assert(r2.allowed === true, 'request 2 allowed')

  const r3 = await armor.checkRateLimit(ctx)
  assert(r3.allowed === true, 'request 3 allowed')

  // 4th should be blocked
  const r4 = await armor.checkRateLimit(ctx)
  assert(r4.allowed === false, 'request 4 blocked (rate limited)')
  assert(r4.remaining === 0, `request 4 remaining=0 (got ${r4.remaining})`)
  assert(r4.resetAt > Date.now(), 'resetAt is in the future')

  // Different user should still be allowed
  const r5 = await armor.checkRateLimit({ userId: 'other-user' })
  assert(r5.allowed === true, 'different user still allowed')

  // Peek should not consume (other-user used 1, so remaining=2, peek doesn't decrement)
  const peek = await armor.peekRateLimit({ userId: 'other-user' })
  assert(peek.remaining === 2, `peek remaining=2 (non-consuming) (got ${peek.remaining})`)
}

async function testBudget() {
  console.log('\n--- Test: Budget Tracking ---')
  const armor = createArmor({
    budget: {
      daily: 1.0,
      monthly: 10.0,
      onExceeded: 'block',
    },
  })

  const ctx = { userId: 'budget-user' }

  // Initially under budget
  const b1 = await armor.checkBudget('gpt-4o-mini', ctx)
  assert(b1.allowed === true, 'initially under budget')
  assert(b1.action === 'pass', `action is pass (got ${b1.action})`)

  // Track some cost
  await armor.trackCost('gpt-4o-mini', 50000, 25000, 'budget-user')

  const dailyCost = await armor.getDailyCost()
  assert(dailyCost > 0, `daily cost tracked: $${dailyCost.toFixed(4)}`)

  const monthlyCost = await armor.getMonthlyCost()
  assert(monthlyCost > 0, `monthly cost tracked: $${monthlyCost.toFixed(4)}`)
}

async function testBudgetDowngrade() {
  console.log('\n--- Test: Budget Downgrade ---')
  const armor = createArmor({
    budget: {
      daily: 0.001, // Very low budget to trigger
      onExceeded: 'downgrade-model',
      downgradeMap: {
        'gpt-4o': 'gpt-4o-mini',
      },
    },
  })

  // Track enough to exceed
  await armor.trackCost('gpt-4o', 100000, 50000)

  const budget = await armor.checkBudget('gpt-4o', {})
  assert(budget.action === 'downgrade-model', `action is downgrade (got ${budget.action})`)
  if (budget.suggestedModel) {
    assert(budget.suggestedModel === 'gpt-4o-mini', `suggested model is gpt-4o-mini (got ${budget.suggestedModel})`)
  }
}

async function testRouting() {
  console.log('\n--- Test: Model Routing ---')
  const armor = createArmor({
    routing: {
      aliases: {
        fast: 'gpt-4o-mini',
        smart: 'gpt-4o',
        claude: 'claude-sonnet-4-20250514',
      },
    },
  })

  assert(armor.resolveModel('fast') === 'gpt-4o-mini', 'resolve fast -> gpt-4o-mini')
  assert(armor.resolveModel('smart') === 'gpt-4o', 'resolve smart -> gpt-4o')
  assert(armor.resolveModel('claude') === 'claude-sonnet-4-20250514', 'resolve claude alias')
  assert(armor.resolveModel('gpt-4o') === 'gpt-4o', 'passthrough non-alias')
}

async function testCache() {
  console.log('\n--- Test: Exact Cache ---')
  const armor = createArmor({
    cache: {
      enabled: true,
      strategy: 'exact',
      ttl: 60,
      maxSize: 10,
    },
  })

  const request = { model: 'gpt-4o', messages: [{ role: 'user', content: 'Hello' }] }

  // Miss initially
  const miss = await armor.getCachedResponse(request)
  assert(miss === undefined, 'cache miss on first call')

  // Set cache
  await armor.setCachedResponse(request, { content: 'Hi there!' })

  // Hit
  const hit = await armor.getCachedResponse(request)
  assert(hit !== undefined, 'cache hit after set')
  assert((hit as any).content === 'Hi there!', 'cached content matches')

  // Different request = miss
  const diffRequest = { model: 'gpt-4o', messages: [{ role: 'user', content: 'Bye' }] }
  const miss2 = await armor.getCachedResponse(diffRequest)
  assert(miss2 === undefined, 'different request = cache miss')
}

async function testCostEstimation() {
  console.log('\n--- Test: Cost Estimation ---')
  const armor = createArmor({})

  // GPT-4o cost estimation
  const cost = armor.estimateCost('gpt-4o', 1000, 500)
  assert(cost > 0, `gpt-4o cost > 0: $${cost.toFixed(6)}`)
  assert(typeof cost === 'number', 'cost is a number')

  // GPT-4o-mini should be cheaper
  const cheapCost = armor.estimateCost('gpt-4o-mini', 1000, 500)
  assert(cheapCost > 0, `gpt-4o-mini cost > 0: $${cheapCost.toFixed(6)}`)
  assert(cheapCost < cost, 'gpt-4o-mini cheaper than gpt-4o')

  // Provider detection
  const provider = armor.getProvider('gpt-4o')
  assert(provider === 'openai', `gpt-4o provider is openai (got ${provider})`)

  const claudeProvider = armor.getProvider('claude-sonnet-4-20250514')
  assert(claudeProvider === 'anthropic', `claude provider is anthropic (got ${claudeProvider})`)
}

async function testPricingAPI() {
  console.log('\n--- Test: Pricing API ---')

  const models = getAllModels()
  assert(models.length > 0, `getAllModels returns ${models.length} models`)

  const gpt4o = getModelPricing('gpt-4o')
  assert(gpt4o !== undefined, 'gpt-4o pricing exists')
  if (gpt4o) {
    assert(gpt4o.input > 0, `gpt-4o input price: $${gpt4o.input}/1M tokens`)
    assert(gpt4o.output > 0, `gpt-4o output price: $${gpt4o.output}/1M tokens`)
  }

  const cost = calculateCost('claude-sonnet-4-20250514', 1000, 500)
  assert(cost > 0, `calculateCost works: $${cost.toFixed(6)}`)

  const provider = getProvider('gemini-2.5-pro')
  assert(provider === 'google', `gemini provider is google (got ${provider})`)
}

async function testLogging() {
  console.log('\n--- Test: Logging ---')
  const armor = createArmor({
    logging: {
      enabled: true,
      include: ['model', 'tokens', 'cost', 'latency'],
      maxEntries: 5,
    },
  })

  // Log some entries
  for (let i = 0; i < 3; i++) {
    await armor.log({
      id: `log-${i}`,
      timestamp: Date.now(),
      model: 'gpt-4o',
      provider: 'openai',
      inputTokens: 100,
      outputTokens: 50,
      cost: 0.001,
      latency: 200,
      cached: false,
      fallback: false,
      rateLimited: false,
    })
  }

  const logs = armor.getLogs()
  assert(logs.length === 3, `3 logs stored (got ${logs.length})`)
  assert(logs[0].model === 'gpt-4o', 'log model correct')
  assert(logs[0].provider === 'openai', 'log provider correct')
}

async function testFallback() {
  console.log('\n--- Test: Fallback Chains ---')
  const armor = createArmor({
    fallback: {
      chains: {
        'gpt-4o': ['gpt-4o', 'gpt-4o-mini', 'claude-sonnet-4-20250514'],
      },
      retries: 1,
      timeout: 5000,
    },
  })

  const request = { model: 'gpt-4o', messages: [{ role: 'user', content: 'test' }] }

  // Primary always fails, should fallback to gpt-4o-mini
  const result = await armor.executeFallback(request, async (model: string) => {
    if (model === 'gpt-4o')
      throw new Error('primary down')
    return { content: `Response from ${model}` }
  })

  assert(result.fallbackUsed === true, 'fallback was used')
  assert(result.attempts > 1, `multiple attempts: ${result.attempts}`)
  assert(result.model === 'gpt-4o-mini', `fell back to gpt-4o-mini (got ${result.model})`)
  assert((result.result as any).content.includes('gpt-4o-mini'), 'response from fallback model')
}

async function testMinimalConfig() {
  console.log('\n--- Test: Minimal Config ---')
  // Should work with empty config
  const armor = createArmor({})

  const rateLimit = await armor.checkRateLimit({ userId: 'test' })
  assert(rateLimit.allowed === true, 'no rate limit config = always allowed')

  const budget = await armor.checkBudget('gpt-4o', {})
  assert(budget.allowed === true, 'no budget config = always allowed')

  const resolved = armor.resolveModel('gpt-4o')
  assert(resolved === 'gpt-4o', 'no routing config = passthrough')
}

// --- Run all tests ---
async function main() {
  console.log('=== ai-armor@0.1.7 — Feature Test Suite ===\n')

  try {
    await testCreateArmor()
    await testRateLimit()
    await testBudget()
    await testBudgetDowngrade()
    await testRouting()
    await testCache()
    await testCostEstimation()
    await testPricingAPI()
    await testLogging()
    await testFallback()
    await testMinimalConfig()
  }
  catch (err) {
    console.error('\nUNEXPECTED ERROR:', err)
    failed++
  }

  console.log(`\n=== Results: ${passed} passed, ${failed} failed ===`)
  process.exit(failed > 0 ? 1 : 0)
}

main()
