// Prints src/wallet_page.blood: the browser wallet page and its script, as the TypeScript CLI serves
// them. Run from BeeGreat/packages/sugar.
const source = await Bun.file('./src/browser-wallet-client.ts').text()
const html = await Bun.file('./src/browser-wallet.html.txt').text()
const script = new Bun.Transpiler({ loader: 'ts', target: 'browser' }).transformSync(source)
const raw = (text: string) => {
  if (text.includes('"##')) throw new Error('the text would end the raw string')
  return `r##"${text}"##`
}
process.stdout.write(`namespace aero

// The page that connects a browser wallet, and its script. Generated from the TypeScript CLI's
// browser-wallet-client.ts and browser-wallet.html.txt by tools/wallet_page.ts. Don't edit.

const WALLET_PAGE_HTML: str = ${raw(html)}

const WALLET_PAGE_SCRIPT: str = ${raw(script)}
`)
