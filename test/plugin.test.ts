import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'

import { createTestContext, readManifest, runCreateThread, runReply, runResolveUrl, runThread, runThreadList } from '@romtenma/siki-site-plugin-sdk/testing'
import type { FetchInit } from '@romtenma/siki-site-plugin-sdk'
import plugin, { datUrl, expiresAt, firstBody, HOST, parseBoardMenu, splitAuthor, splitLevel, THREAD_LIMIT, TOP_URL, writeUrl } from '../src/index'

// SETTING.TXT, the lists and the dat here are written in the form bbs.eddibb.cc served
// them (December 2026) rather than copied, so the tests hold no one's posts. ctx.fetch
// gives text already decoded from Shift_JIS, so byte counts are made up but consistent.

const { manifest, errors } = readManifest(join(__dirname, '..'))
const domains = manifest?.domains ?? []
const KEY = '1797514605'
const board = { type: 'board', host: HOST, board: 'liveedge' } as const
const thread = { type: 'thread', host: HOST, board: 'liveedge', threadkey: KEY } as const
const BASE = `https://${HOST}/liveedge/`
const THREAD_URL = `https://${HOST}/test/read.cgi/liveedge/${KEY}/`
const DAT = datUrl('liveedge', KEY)

const NONAME = 'エッヂの名無し'
const DAT_TEXT = [
  `${NONAME} </b>(L20 Cerk-6mGB)<b><><>2026/12/17(木) 22:36:45.830 ID:GKqSL87kJ<> !metadent:vvv - configured<br>前スレ<br>http://bbs.eddibb.cc/test/read.cgi/liveedge/1797510179/ <>【MX】実況&#39;テスト&#39;★2`,
  `${NONAME} </b>(L7 ZjtU-6ems)<b><>sage<>2026/12/17(木) 22:36:48.525 ID:3tQEyasTg<> it&#039;s �ok <>`,
].join('\n') + '\n'

const range = (init: FetchInit) => init.headers?.range

test('the manifest is valid and declares the domain, slips, replies and threads', () => {
  assert.deepEqual(errors, [])
  assert.equal(manifest?.id, 'eddi')
  assert.deepEqual(manifest?.domains, ['eddibb.cc'])
  assert.equal(manifest?.http2, undefined)
  assert.deepEqual(manifest?.thread, { slip: true })
  assert.deepEqual(manifest?.post, { reply: true, createThread: true })
})

test('URLs resolve with the built-in interpreter\'s host, board and key', async () => {
  const ctx = createTestContext()
  const resolve = async (url: string) => (await runResolveUrl(plugin, url, ctx, domains))
  assert.deepEqual((await resolve(BASE)).ref, board)
  assert.deepEqual((await resolve(`http://${HOST}/liveedge`)).ref, board)
  assert.deepEqual((await resolve(`https://${HOST}/experiment?x=1`)).ref, { ...board, board: 'experiment' })
  assert.deepEqual((await resolve(THREAD_URL)).ref, thread)
  assert.deepEqual((await resolve(`http://${HOST}/test/read.cgi/liveedge/${KEY}/`)).ref, thread, 'links in old posts are http')
  assert.deepEqual((await resolve(`${THREAD_URL}5-10`)).ref, { ...thread, res: 5 })
  assert.deepEqual((await resolve(`${THREAD_URL}l50`)).ref, thread)
  assert.deepEqual((await resolve(`https://${HOST}/liveedge/${KEY}`)).ref, thread, 'the site\'s own thread page')
  assert.deepEqual((await resolve(`https://${HOST}/liveedge/${KEY}/12`)).ref, { ...thread, res: 12 })
  assert.deepEqual((await resolve(DAT)).ref, thread)
  assert.deepEqual((await resolve(`https://${HOST}/liveedge/kako/1797/17975/${KEY}.dat`)).ref, thread)
  for (const url of [`https://${HOST}/`, `https://${HOST}/test/`, `https://${HOST}/terms`, `https://${HOST}/notices`, `https://${HOST}/notices/abc`,
    `https://${HOST}/auth-code`, `https://${HOST}/robots.txt`, `https://${HOST}/liveedge/12345`, `https://${HOST}/liveedge/subject.txt`,
    'https://eddibb.cc/liveedge', 'https://example.org/liveedge/']) {
    assert.equal((await resolve(url)).ref, null, url)
  }
  assert.equal(plugin.buildUrl({ ...thread, res: 3 }), `${THREAD_URL}3`)
  assert.equal(plugin.buildUrl(board), BASE)
})

test('the board reads SETTING.TXT and subject-metadent.txt in Shift_JIS, with the starter\'s id as the author', async () => {
  const ctx = createTestContext({
    routes: {
      [`${BASE}SETTING.TXT`]: 'liveedge@liveedge\nBBS_TITLE=エッヂ\nBBS_NONAME_NAME=エッヂの名無し\n',
      [`${BASE}subject-metadent.txt`]: [
        `${KEY}.dat<>【MX】実況★2 [tEAhGKqJ★] (525)`,
        '1797514288.dat<>【&#128059;出没注意】Mリーグ実況 [Nzyc/V+.★] (381)',
        '1797514862.dat<>題名 [ ]  [O8D96YOJ★] (3)',
        'broken',
      ].join('\n'),
    },
  })
  assert.deepEqual(await plugin.getBoardInfo!(board, ctx), { title: 'エッヂ', noname: NONAME, threadLimit: THREAD_LIMIT })
  const { rows, warnings } = await runThreadList(plugin, board, ctx)
  assert.deepEqual(warnings, [])
  assert.deepEqual(rows, [
    { threadkey: KEY, title: '【MX】実況★2', resCount: 525, createdAt: Number(KEY) * 1000, author: 'tEAhGKqJ' },
    { threadkey: '1797514288', title: '【🐻出没注意】Mリーグ実況', resCount: 381, createdAt: 1797514288000, author: 'Nzyc/V+.' },
    { threadkey: '1797514862', title: '題名 [ ]', resCount: 3, createdAt: 1797514862000, author: 'O8D96YOJ' },
  ])
  assert.deepEqual(ctx.requests.map(r => r.url), [`${BASE}SETTING.TXT`, `${BASE}subject-metadent.txt`], 'subject.txt is not read')
  for (const r of ctx.requests) {
    assert.equal(r.init.encoding, 'cp932')
    assert.equal(r.init.headers, undefined, 'no user agent of its own, as the built-in')
  }
})

test('without subject-metadent.txt the list opens from subject.txt', async () => {
  const subject = `${KEY}.dat<>【MX】実況★2 (525)\n1788119501.dat<>レベル確認スレ [iDpckleo★] (539)\n`
  const expected = [
    { threadkey: KEY, title: '【MX】実況★2', resCount: 525, createdAt: Number(KEY) * 1000 },
    { threadkey: '1788119501', title: 'レベル確認スレ', resCount: 539, createdAt: 1788119501000, author: 'iDpckleo' },
  ]
  const missing = createTestContext({ routes: { [`${BASE}subject.txt`]: subject } })
  assert.deepEqual((await runThreadList(plugin, board, missing)).rows, expected)
  const failed = createTestContext({ routes: { [`${BASE}subject.txt`]: subject, [`${BASE}subject-metadent.txt`]: () => { throw new Error('reset') } } })
  assert.deepEqual((await runThreadList(plugin, board, failed)).rows, expected)
  const garbled = createTestContext({ routes: { [`${BASE}subject.txt`]: subject, [`${BASE}subject-metadent.txt`]: '<!DOCTYPE html><html>' } })
  assert.deepEqual((await runThreadList(plugin, board, garbled)).rows, expected, 'a page that is no list is not taken for an empty board')
  const empty = createTestContext({ routes: { [`${BASE}subject-metadent.txt`]: '' } })
  assert.deepEqual((await runThreadList(plugin, board, empty)).rows, [], 'an empty board')
  await assert.rejects(plugin.getThreadList(board, createTestContext()), (e: any) => e.code === 'not_found')
  assert.deepEqual(await plugin.getBoardInfo!(board, createTestContext()), { threadLimit: THREAD_LIMIT }, 'a board without SETTING.TXT still opens')
})

test('a thread is read whole: levels come off the names, it expires after the board\'s lifetime, and it updates from its byte length', async () => {
  const REST = `${NONAME} </b>(dG8F-4eR0)<b><><>2026/12/17(木) 22:36:56.171 ID:4ISf9dTzU<> 3 <>\n`
  const ctx = createTestContext({
    routes: { [DAT]: (_url, init) => {
      const r = range(init as FetchInit)
      if (r === 'bytes=0-') return { status: 206, text: DAT_TEXT, headers: { 'content-range': 'bytes 0-599/600' } }
      if (r === 'bytes=599-') return { status: 206, text: `\n${REST}`, headers: { 'content-range': 'bytes 599-699/700' } }
      return { status: 416 }
    } },
  })
  const { page, text, warnings } = await runThread(plugin, thread, ctx)
  assert.deepEqual(warnings, [])
  assert.equal(page.title, "【MX】実況'テスト'★2")
  assert.equal(page.author, undefined, 'the dat does not name the starter; Siki takes it from the list')
  assert.equal(page.cursor, '600:2')
  assert.equal(page.expiresAt, Number(KEY) * 1000 + 12 * 60 * 60 * 1000)
  const [one, two] = page.posts
  assert.equal(one.name, `${NONAME} </b>(Cerk-6mGB)<b>`, 'the identifier stays for Siki\'s slip handling')
  assert.deepEqual(one.level, { label: 'L20', value: 20 })
  assert.equal(one.dateText, '2026/12/17(木) 22:36:45.830 ID:GKqSL87kJ')
  assert.equal(one.body, ' !metadent:vvv - configured<br>前スレ<br>http://bbs.eddibb.cc/test/read.cgi/liveedge/1797510179/ <br><hr>※レベルと識別子を表示')
  assert.equal(two.body, " it's ok ", '&#39; is decoded and U+FFFD dropped, as the built-in')
  assert.deepEqual(two.level, { label: 'L7', value: 7 })
  assert.match(text.split('\n')[0], /<>L20<>20$/, 'the level goes in the lname and lvl columns')

  const { page: next } = await runThread(plugin, thread, ctx, { knownCount: 2, cursor: page.cursor })
  assert.deepEqual(next.posts.map(p => p.num), [3])
  assert.equal(next.posts[0].name, `${NONAME} </b>(dG8F-4eR0)<b>`)
  assert.equal(next.posts[0].level, undefined, '!metadent:vv shows no level')
  assert.equal(next.cursor, '700:3')
  assert.equal(next.title, undefined)

  const other = await runThread(plugin, { ...thread, board: 'experiment' }, createTestContext({ routes: { [datUrl('experiment', KEY)]: DAT_TEXT } }))
  assert.equal(other.page.expiresAt, undefined, 'only liveedge has a fixed lifetime')
  assert.equal(expiresAt('constructor', KEY), undefined)

  const missing = createTestContext({ routes: { [DAT]: { status: 404 } } })
  await assert.rejects(plugin.getThread(thread, { knownCount: 2, retry: false }, missing), (e: any) => e.code === 'gone')
})

test('a thread that left the board is read from its kako path and is archived', async () => {
  const kako = `https://${HOST}/liveedge/kako/1797/17975/${KEY}.dat`
  const ctx = createTestContext({ routes: { [DAT]: { status: 206, url: kako, text: DAT_TEXT, headers: { 'content-range': 'bytes 0-599/600' } } } })
  const { page } = await runThread(plugin, thread, ctx)
  assert.equal(page.archived, true)
  assert.equal(page.posts.length, 2)
})

test('levels and post 1\'s body in detail', () => {
  assert.deepEqual(splitLevel(`${NONAME} </b>(L3)<b>`), { name: NONAME + ' ', level: { label: 'L3', value: 3 } }, '!metadent:v shows the level alone')
  assert.deepEqual(splitLevel(`${NONAME} </b>(Cerk-6mGB)<b>`), { name: `${NONAME} </b>(Cerk-6mGB)<b>` })
  assert.deepEqual(splitLevel('名前 ◆AbeShinzoG2A </b>(L05 abcd-4a)<b>'), { name: '名前 ◆AbeShinzoG2A </b>(abcd-4a)<b>', level: { label: 'L5', value: 5 } })
  assert.deepEqual(splitLevel('</b>(L1x)<b>'), { name: '</b>(L1x)<b>' })
  assert.deepEqual(splitAuthor({ threadkey: KEY, title: '[x★]', resCount: 1 }), { threadkey: KEY, title: '[x★]', resCount: 1 }, 'a title that is only the id stays')
  assert.equal(firstBody(' !metadent:v - configured<br>本文'), ' !metadent:v - configured<br>本文<br><hr>※レベルを表示')
  assert.equal(firstBody('!metadent:vv - configured'), '!metadent:vv - configured<br><hr>※識別子を表示')
  assert.equal(firstBody(' !metadent:v - forced <br>本文'), ' !metadent:v - forced <br>本文', 'a type the board forces is not explained, as the built-in')
  assert.equal(firstBody('本文<br>!metadent:vvv - configured'), '本文<br>!metadent:vvv - configured', 'only at the start')
})

test('a reply goes in Shift_JIS with the fields and headers of Siki\'s built-in 2ch writing and the built-in\'s accept-encoding', async () => {
  const done = { text: '<html><!-- 2ch_X:true -->\n<head>\n<title>書きこみました</title>\n</head>\n<body>書きこみました</body>\n</html>', headers: { 'x-resnum': '13' } }
  const ctx = createTestContext({ routes: { [`POST ${writeUrl()}`]: done }, domains })
  const { result } = await runReply(plugin, thread, ctx, { name: '名無し', mail: 'sage', message: '〜テスト～' }, domains)
  assert.deepEqual(result, { status: 'posted', num: 13 })
  const [{ url, init }] = ctx.sends
  assert.equal(url, `https://${HOST}/test/bbs.cgi`)
  assert.equal(init.encoding, 'cp932')
  assert.deepEqual(init.headers, {
    referer: THREAD_URL, 'content-type': 'application/x-www-form-urlencoded', accept: '*/*', 'upgrade-insecure-requests': '1', 'accept-encoding': 'gzip, deflate, br',
  })
  const form = init.body as Record<string, string>
  assert.deepEqual(Object.keys(form), ['submit', 'time', 'bbs', 'key', 'FROM', 'mail', 'MESSAGE'])
  assert.deepEqual([form.submit, form.bbs, form.key, form.FROM, form.MESSAGE], ['書き込む', 'liveedge', KEY, '名無し', '&#12316;テスト&#12316;'])

  const created = createTestContext({ routes: { [`POST ${writeUrl()}`]: done }, domains })
  assert.equal((await runCreateThread(plugin, board, created, { subject: '新スレ', message: '本文' }, domains)).result.status, 'posted')
  const t = created.sends[0].init
  assert.equal((t.headers as Record<string, string>).referer, BASE)
  assert.equal((t.headers as Record<string, string>)['accept-encoding'], 'gzip, deflate, br')
  assert.deepEqual(t.body, { submit: '新規スレッド作成', time: (t.body as any).time, bbs: 'liveedge', FROM: '', mail: '', MESSAGE: '本文', subject: '新スレ' })
})

test('the site\'s authentication answer asks to confirm, with the code and URL it gives; errors show as the site wrote them', async () => {
  const page = (message: string) => [
    '<html><!-- 2ch_X:error -->', '<head>', '    <meta http-equiv="Content-Type" content="text/html; charset=x-sjis">',
    '    <meta name="error_code" content="E-0">', '    <title>ＥＲＲＯＲ</title>', '</head>', '<body>', '    エラー！<br>', `    ${message}`, '</body>', '</html>',
  ].join('\n')
  let answer = page(`認証コード'123456'を用いて、以下のURLから認証を行ってください \n https://${HOST}/auth-code`)
  const ctx = createTestContext({ routes: { [`POST ${writeUrl()}`]: () => ({ status: 401, text: answer }) }, domains })
  assert.deepEqual((await runReply(plugin, thread, ctx, { message: 'a' }, domains)).result,
    { status: 'confirm', message: `エラー！ 認証コード'123456'を用いて、以下のURLから認証を行ってください https://${HOST}/auth-code` })
  answer = page('スレッドストッパーが働いたみたいなので書き込めません')
  assert.deepEqual((await runReply(plugin, thread, ctx, { message: 'a' }, domains)).result,
    { status: 'error', message: 'エラー！ スレッドストッパーが働いたみたいなので書き込めません' })
})

test('getBoards reads board links from the top page and skips non-board paths', async () => {
  const html = [
    '<html><body><h1>エッヂ掲示板</h1>',
    '<a href="/experiment">試験板</a>',
    '<a href="/liveedge/">エッヂ</a>',
    '<a href="/liveedge">エッヂ重複</a>',
    '<a href="/auth-code">認証ページ</a>',
    '<a href="/terms">利用規約</a>',
    '<a href="https://example.com/other">外部</a>',
    '</body></html>',
  ].join('\n')
  const ctx = createTestContext({ routes: { [TOP_URL]: html } })
  assert.deepEqual(await plugin.getBoards!(ctx), [
    {
      category: 'エッヂ',
      boards: [
        { title: '試験板', url: `https://${HOST}/experiment/` },
        { title: 'エッヂ', url: `https://${HOST}/liveedge/` },
      ],
    },
  ])
  assert.deepEqual(parseBoardMenu('<html><body>no links</body></html>'), [])
})
