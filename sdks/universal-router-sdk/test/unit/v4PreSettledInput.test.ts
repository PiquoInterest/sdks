import { expect } from 'chai'
import { CurrencyAmount, TradeType } from '@uniswap/sdk-core'
import { CommandType } from '../../src/utils/routerCommands'
import { ROUTER_AS_RECIPIENT } from '../../src/utils/constants'
import { SwapRouter } from '../../src/swapRouter'
import { TEST_RECIPIENT_ADDRESS } from '../utils/addresses'
import { buildTrade, makeV4Pool, parseCommands, swapOptions, WETH, USDC } from '../utils/uniswapData'
import { Route as V4Route, Trade as V4Trade, URVersion, V4BaseActionsParser } from '@uniswap/v4-sdk'

const ONE_ETH = '1000000000000000000'
const ONE_USDC = '1000000'
const HOOK_THAT_REQUIRES_PRE_SETTLED_INPUT = '0x0000000000000000000000000000000000000088'

function getV4Actions(calldata: string) {
  const { commandTypes, inputs } = parseCommands(calldata)
  const v4Index = commandTypes.indexOf(CommandType.V4_SWAP)
  expect(v4Index).to.not.equal(-1)
  return V4BaseActionsParser.parseCalldata(inputs[v4Index], URVersion.V2_0).actions
}

function getNamedParam(action: any, name: string) {
  return action.params.find((param: any) => param.name === name)?.value
}

describe('V4 pre-settled input mode', () => {
  const HOOKED_WETH_USDC_V4 = makeV4Pool(WETH, USDC, HOOK_THAT_REQUIRES_PRE_SETTLED_INPUT)

  it('keeps legacy swap ordering by default for hooked v4 pools', () => {
    const trade = V4Trade.createUncheckedTrade({
      route: new V4Route([HOOKED_WETH_USDC_V4], WETH, USDC),
      inputAmount: CurrencyAmount.fromRawAmount(WETH, ONE_ETH),
      outputAmount: CurrencyAmount.fromRawAmount(USDC, ONE_USDC),
      tradeType: TradeType.EXACT_INPUT,
    })

    const actions = getV4Actions(SwapRouter.swapCallParameters(buildTrade([trade]), swapOptions({})).calldata)

    expect(actions.map((action) => action.actionName)).to.deep.equal(['SWAP_EXACT_IN', 'SETTLE', 'TAKE'])
  })

  it('encodes settle-swap-take for exact-input hooked v4 swaps when enabled', () => {
    const trade = V4Trade.createUncheckedTrade({
      route: new V4Route([HOOKED_WETH_USDC_V4], WETH, USDC),
      inputAmount: CurrencyAmount.fromRawAmount(WETH, ONE_ETH),
      outputAmount: CurrencyAmount.fromRawAmount(USDC, ONE_USDC),
      tradeType: TradeType.EXACT_INPUT,
    })
    const options = swapOptions({ recipient: TEST_RECIPIENT_ADDRESS, v4PreSettledInput: true })

    const actions = getV4Actions(SwapRouter.swapCallParameters(buildTrade([trade]), options).calldata)

    expect(actions.map((action) => action.actionName)).to.deep.equal(['SETTLE', 'SWAP_EXACT_IN', 'TAKE'])
    expect(getNamedParam(actions[0], 'amount').toString()).to.equal(ONE_ETH)
    expect(getNamedParam(actions[0], 'payerIsUser')).to.equal(true)
    expect(getNamedParam(actions[1], 'swap').amountIn.toString()).to.equal('0')
  })

  it('refunds unused exact-output input to the recipient when the user funded the pre-settlement', () => {
    const trade = V4Trade.createUncheckedTrade({
      route: new V4Route([HOOKED_WETH_USDC_V4], WETH, USDC),
      inputAmount: CurrencyAmount.fromRawAmount(WETH, ONE_ETH),
      outputAmount: CurrencyAmount.fromRawAmount(USDC, ONE_USDC),
      tradeType: TradeType.EXACT_OUTPUT,
    })
    const options = swapOptions({ recipient: TEST_RECIPIENT_ADDRESS, v4PreSettledInput: true })

    const actions = getV4Actions(SwapRouter.swapCallParameters(buildTrade([trade]), options).calldata)

    expect(actions.map((action) => action.actionName)).to.deep.equal(['SETTLE', 'SWAP_EXACT_OUT', 'TAKE', 'TAKE'])
    expect(getNamedParam(actions[0], 'payerIsUser')).to.equal(true)
    expect(getNamedParam(actions[0], 'amount').toString()).to.equal(
      trade.maximumAmountIn(options.slippageTolerance).quotient.toString()
    )
    expect(getNamedParam(actions[1], 'swap').amountInMaximum.toString()).to.equal(
      trade.maximumAmountIn(options.slippageTolerance).quotient.toString()
    )
    expect(getNamedParam(actions[2], 'recipient')).to.equal(TEST_RECIPIENT_ADDRESS)
    expect(getNamedParam(actions[2], 'amount').toString()).to.equal(ONE_USDC)
    expect(getNamedParam(actions[3], 'recipient')).to.equal(TEST_RECIPIENT_ADDRESS)
    expect(getNamedParam(actions[3], 'amount').toString()).to.equal('0')
  })

  it('returns unused exact-output router-funded input back to the router balance', () => {
    const trade = V4Trade.createUncheckedTrade({
      route: new V4Route([HOOKED_WETH_USDC_V4], WETH, USDC),
      inputAmount: CurrencyAmount.fromRawAmount(WETH, ONE_ETH),
      outputAmount: CurrencyAmount.fromRawAmount(USDC, ONE_USDC),
      tradeType: TradeType.EXACT_OUTPUT,
    })
    const options = swapOptions({ recipient: TEST_RECIPIENT_ADDRESS, useRouterBalance: true, v4PreSettledInput: true })

    const actions = getV4Actions(SwapRouter.swapCallParameters(buildTrade([trade]), options).calldata)

    expect(actions.map((action) => action.actionName)).to.deep.equal(['SETTLE', 'SWAP_EXACT_OUT', 'TAKE', 'TAKE'])
    expect(getNamedParam(actions[0], 'payerIsUser')).to.equal(false)
    expect(getNamedParam(actions[3], 'recipient')).to.equal(ROUTER_AS_RECIPIENT)
    expect(getNamedParam(actions[3], 'amount').toString()).to.equal('0')
  })
})
