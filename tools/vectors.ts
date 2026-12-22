// Prints test vectors computed by viem and JavaScript for src/core_tests.blood.
// Run from BeeGreat/packages/sugar so that viem resolves.
import { encodeFunctionData, parseAbi, formatUnits, parseUnits, getAddress, encodePacked } from 'viem'
const q = (s: string) => JSON.stringify(s)
const nums = [0, 1, -1, 0.1, 1.5e-7, 1e-6, 123456789.125, 1e20, 1e21, 1.2345e21, 1e22, 5e-324, 1.7976931348623157e308, 100, 0.000001234, 4.35, 2 / 3, -0.00001, 9007199254740993, 3006.4500000000003]
console.log('// js_num'); for (const x of nums) console.log(`    assert js_num(${/e|\./.test(String(x)) ? String(x).replace('e+', 'e') : String(x) + '.0'}) == ${q(String(x))}`)
console.log('// u256_to_f64'); for (const s of ['9007199254740993', '9007199254740995', '18446744073709551615', '340282366920938463463374607431768211455', '123456789012345678901234567890', '115792089237316195423570985008687907853269984665640564039457584007913129639935', '36893488147419103233', '79228162514264337593543950336'])
  console.log(`    assert js_num(u256_to_f64(uint.U256.parse_dec("${s}")?)) == ${q(String(Number(BigInt(s))))}`)
console.log('// format_units'); for (const [s, d] of [['0', 18], ['1', 18], ['1000000000000000000', 18], ['1234567890', 6], ['1230000', 6], ['5', 0], ['100', 2], ['123', 3]] as const) console.log(`    assert format_units(uint.U256.parse_dec("${s}")?, ${d}) == ${q(formatUnits(BigInt(s), d))}`)
console.log('// parse_units'); for (const [s, d] of [['1.5', 18], ['0.1', 6], ['0.1234567', 6], ['0.9999999', 6], ['1.9999995', 6], ['12', 0], ['1.5', 0], ['1.4', 0], ['0', 6], ['1.25', 1], ['1.05', 1], ['.5', 2]] as const) console.log(`    assert parse_units("${s}", ${d})?.to_str() == ${q(String(parseUnits(s, d)))}`)
const a = getAddress('0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'), b = getAddress('0xcaf22ce31298cf2bf1d152862f80216478ad7c67')
console.log('// abi'); console.log(q(encodeFunctionData({ abi: parseAbi(['function execute(bytes,bytes[])']), args: ['0x0b00', ['0x1234', `0x${'ab'.repeat(33)}`]] })))
console.log(q(encodeFunctionData({ abi: parseAbi(['function claimBribes(address[],address[][],uint256)']), args: [[a, b], [[a], [b, a]], 7n] })))
console.log(q(encodeFunctionData({ abi: parseAbi(['struct M { address a; int24 t; uint256 v; }', 'function mint(M)', ]), args: [{ a, t: -887200, v: 5n }] })))
console.log(q(encodeFunctionData({ abi: parseAbi(['struct C { address target; bool allowFailure; bytes callData; }', 'function aggregate3(C[])']), args: [[{ target: a, allowFailure: true, callData: '0x01' }, { target: b, allowFailure: true, callData: '0x' }]] })))
console.log(q(encodePacked(['address', 'int24', 'address'], [a, -100, b])))
