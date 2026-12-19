// Siki site plugin for エッヂ (bbs.eddibb.cc), the 2ch-compatible boards served by eddist.
//
//   https://bbs.eddibb.cc/<board>                               → board
//   https://bbs.eddibb.cc/<board>/<key>[/<n>]                   → thread [post n]
//   https://bbs.eddibb.cc/test/read.cgi/<board>/<key>/[<n>]     → thread [post n]
//   https://bbs.eddibb.cc/<board>/dat/<key>.dat                 → thread
//
// References use the same host, board and key as the built-in interpreter, so its logs
// (site eddibb.cc) continue.
//
// Reading: SETTING.TXT and the dat in Shift_JIS, with the parts in
// @romtenma/siki-site-plugin-sdk/bbs2ch. The list is subject-metadent.txt, which adds each thread
// starter's id as `[id★]`; subject.txt when that cannot be read. A dat that left the board
// is redirected to its kako path. The level the site appends to names, `(L20 xxxx-xxxx)`,
// comes off as Post.level; the identifier stays for Siki's 2ch slip handling.
// Writing: /test/bbs.cgi with the fields Siki's built-in 2ch writing sent.
// See docs/Site_Plugin_2ch_Compatible_Plan.md §13 in the Siki repository.

import type {
  BoardInfo, BoardMenuCategory, BoardMenuEntry, BoardRef, Post, PostContext, PostDraft, PostResult, SiteContext,
  SitePlugin, SiteRef, ThreadDraft, ThreadFetchOptions, ThreadPage, ThreadRef, ThreadRow,
} from '@romtenma/siki-site-plugin-sdk'
import {
  boardInfoOf, parseDat, parseSetting, parseSubject, plainText, postForm, readDat, sendPost,
} from '@romtenma/siki-site-plugin-sdk/bbs2ch'

export const HOST = 'bbs.eddibb.cc'
const ENCODING = 'cp932'

const BOARD_RE = /^[A-Za-z0-9_]{1,64}$/
/** Top-level paths of the site that are not boards. */
const NOT_BOARDS = new Set(['test', 'api', 'assets', 'notices', 'terms', 'user', 'kako', 'dat'])
const KEY_RE = /^\d{9,10}$/

const boardOk = (board: string) => BOARD_RE.test(board) && !NOT_BOARDS.has(board.toLowerCase())
const refOk = (ref: SiteRef) => ref.host === HOST && boardOk(ref.board) && (ref.type === 'board' || KEY_RE.test(ref.threadkey))

export const TOP_URL = `https://${HOST}/`
export const boardUrl = (board: string) => `https://${HOST}/${board}/`
export const threadUrl = (board: string, key: string, res?: number) => `https://${HOST}/test/read.cgi/${board}/${key}/${res ? res : ''}`
export const datUrl = (board: string, key: string) => `https://${HOST}/${board}/dat/${key}.dat`
export const writeUrl = () => `https://${HOST}/test/bbs.cgi`

/** Posts a thread may hold; SETTING.TXT does not say, and the built-in set this. */
export const THREAD_LIMIT = 1000

/** Milliseconds from a thread's creation until the site removes it, by board (as the built-in). */
export const THREAD_LIFETIMES: Record<string, number> = {
  liveedge: 12 * 60 * 60 * 1000,
}

/** When the site is expected to remove a thread, for boards with a fixed lifetime. */
export function expiresAt(board: string, key: string): number | undefined {
  const lifetime = Object.hasOwn(THREAD_LIFETIMES, board) ? THREAD_LIFETIMES[board] : undefined
  return lifetime ? Number(key) * 1000 + lifetime : undefined
}

const fetchText = (ctx: SiteContext, url: string) => ctx.fetch(url, { encoding: ENCODING })

/**
 * A list row's title with the starter's id taken off its end (`title [id★]`), as
 * subject-metadent.txt writes it. The id goes to author without the ★, as the built-in
 * showed it.
 */
export function splitAuthor(row: ThreadRow): ThreadRow {
  const m = row.title.match(/^(.*?)\s+\[([^\[\]\s]+)★\]$/)
  if (!m || !m[1].trim()) return row
  return { ...row, title: m[1].trim(), author: m[2] }
}

/** The list: subject-metadent.txt or subject.txt, with the starter's id taken off titles. */
export const parseList = (text: string): ThreadRow[] => parseSubject(text).map(splitAuthor)

/**
 * The name's level, taken off as Post.level. eddist appends `</b>(L<n>)<b>` (!metadent:v),
 * `</b>(<id>)<b>` (vv) or `</b>(L<n> <id>)<b>` (vvv) after the name; the identifier stays
 * as `</b>(<id>)<b>` for Siki's slip handling.
 */
export function splitLevel(name: string): { name: string, level?: Post['level'] } {
  const matches = [...name.matchAll(/<\/b>\s?\(L(\d{1,6})(?: ([^\s()<>]+))?\)<b>/g)]
  const m = matches.at(-1)
  if (!m) return { name }
  const rest = m[2] ? `</b>(${m[2]})<b>` : ''
  return {
    name: name.slice(0, m.index) + rest + name.slice(m.index! + m[0].length),
    level: { label: `L${Number(m[1])}`, value: Number(m[1]) },
  }
}

/** What each `!metadent:<type> - configured` shows, as eddist writes names. */
const METADENT_NOTES: Record<string, string> = {
  v: 'レベルを表示',
  vv: '識別子を表示',
  vvv: 'レベルと識別子を表示',
}

/**
 * Post 1's body: a thread that set `!metadent:<type>` starts with
 * `!metadent:<type> - configured`, which the built-in explained after the body.
 */
export function firstBody(body: string): string {
  const type = body.match(/^\s*!metadent:(v{1,3}) - configured(?:<br>|\s*$)/)?.[1]
  const note = type ? METADENT_NOTES[type] : undefined
  return note ? `${body}<br><hr>※${note}` : body
}

/** The posts of dat text whose first line is post `from`, as the built-in read them. */
export function parseThread(text: string, from = 1): { posts: Post[], title?: string } {
  // The built-in turned &#39; into ' throughout the dat.
  const { posts, title } = parseDat(text, from, line => line.replace(/&#0*39;/g, "'"))
  for (const post of posts) {
    const { name, level } = splitLevel(post.name)
    post.name = name
    if (level) post.level = level
    // Bytes that are not Shift_JIS decode to U+FFFD; the built-in dropped them from bodies.
    post.body = post.body.replace(/\uFFFD/g, '')
    if (post.num === 1) post.body = firstBody(post.body)
  }
  return { posts, ...(title ? { title } : {}) }
}

/** Sent with posts besides the SDK's, as the built-in did. */
export const POST_HEADERS: Record<string, string> = { 'accept-encoding': 'gzip, deflate, br' }

/** Parses board links from the bbs.eddibb.cc top page into a BBSMenu category. */
export function parseBoardMenu(html: string): BoardMenuCategory[] {
  const boards: BoardMenuEntry[] = []
  const seen = new Set<string>()
  const linkRe = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s<>]+))[^>]*>([\s\S]*?)<\/a>/gi
  for (const m of html.matchAll(linkRe)) {
    const href = (m[1] ?? m[2] ?? m[3] ?? '').trim()
    const title = plainText(m[4] ?? '')
    if (!href || !title) continue
    let parsedUrl: URL
    try {
      parsedUrl = new URL(href, TOP_URL)
    } catch {
      continue
    }
    if (parsedUrl.hostname.toLowerCase() !== HOST) continue
    const b = parsedUrl.pathname.match(/^\/([^/]+)\/?$/)
    if (!b || !boardOk(b[1]) || seen.has(b[1])) continue
    seen.add(b[1])
    boards.push({ title, url: boardUrl(b[1]) })
  }
  return boards.length ? [{ category: 'エッヂ', boards }] : []
}

const plugin: SitePlugin = {
  resolveUrl(url: URL): SiteRef | null {
    if (url.hostname.toLowerCase() !== HOST || !/^https?:$/.test(url.protocol)) return null
    const path = url.pathname
    const thread = path.match(/^\/(?:test\/read\.cgi\/)?([^/]+)\/(\d{9,10})(?:\/(.*))?$/)
    if (thread) {
      const [, board, threadkey, rest] = thread
      if (!boardOk(board)) return null
      // …/5, …/5-10, …/5n name post 5; l50 and -100 name no single post.
      const n = Number(rest?.match(/^(\d+)(?:[-n,]|$)/)?.[1] ?? 0)
      return { type: 'thread', host: HOST, board, threadkey, ...(n >= 1 ? { res: n } : {}) }
    }
    const dat = path.match(/^\/([^/]+)\/(?:dat|kako\/\d{4}\/\d{5})\/(\d{9,10})\.dat$/)
    if (dat) return boardOk(dat[1]) ? { type: 'thread', host: HOST, board: dat[1], threadkey: dat[2] } : null
    const board = path.match(/^\/([^/]+)\/?$/)
    if (board && boardOk(board[1])) return { type: 'board', host: HOST, board: board[1] }
    return null
  },

  buildUrl(ref: SiteRef): string {
    return ref.type === 'board' ? boardUrl(ref.board) : threadUrl(ref.board, ref.threadkey, ref.res)
  },

  async getBoards(ctx: SiteContext): Promise<BoardMenuCategory[]> {
    const res = await ctx.fetch(TOP_URL)
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`)
    return parseBoardMenu(res.text)
  },

  async getBoardInfo(ref: BoardRef, ctx: SiteContext): Promise<BoardInfo> {
    if (!refOk(ref)) throw ctx.errors.notFound()
    const res = await fetchText(ctx, `${boardUrl(ref.board)}SETTING.TXT`)
    const info = res.status === 200 ? boardInfoOf(parseSetting(res.text)) : {}
    return { threadLimit: THREAD_LIMIT, ...info }
  },

  async getThreadList(ref: BoardRef, ctx: SiteContext): Promise<ThreadRow[]> {
    if (!refOk(ref)) throw ctx.errors.notFound()
    const base = boardUrl(ref.board)
    // subject-metadent.txt names each thread's starter; subject.txt is the fallback.
    const metadent = await fetchText(ctx, `${base}subject-metadent.txt`).catch((e: unknown) => {
      ctx.log.info(`${base}subject-metadent.txt could not be read: ${e instanceof Error ? e.message : e}`)
      return undefined
    })
    if (metadent?.status === 200) {
      const rows = parseList(metadent.text)
      if (rows.length || !metadent.text.trim()) return rows
    } else if (metadent) {
      ctx.log.info(`${base}subject-metadent.txt answered HTTP ${metadent.status}`)
    }
    const res = await fetchText(ctx, `${base}subject.txt`)
    if (res.status === 404) throw ctx.errors.notFound()
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`)
    return parseList(res.text)
  },

  async getThread(ref: ThreadRef, opts: ThreadFetchOptions, ctx: SiteContext): Promise<ThreadPage> {
    if (!refOk(ref)) throw ctx.errors.notFound()
    const page = await readDat(opts, ctx, { url: datUrl(ref.board, ref.threadkey), encoding: ENCODING, parse: parseThread })
    const expires = expiresAt(ref.board, ref.threadkey)
    return expires === undefined ? page : { ...page, expiresAt: expires }
  },

  post: {
    async reply(ref: ThreadRef, draft: PostDraft, ctx: PostContext): Promise<PostResult> {
      if (!refOk(ref)) return { status: 'error', message: 'スレッドの URL が正しくありません' }
      return sendPost(ctx, {
        url: writeUrl(),
        referer: threadUrl(ref.board, ref.threadkey),
        form: postForm(draft, { board: ref.board, threadkey: ref.threadkey }),
        confirmed: draft.confirmed,
        headers: POST_HEADERS,
      })
    },

    async createThread(ref: BoardRef, draft: ThreadDraft, ctx: PostContext): Promise<PostResult> {
      if (!refOk(ref)) return { status: 'error', message: '板の URL が正しくありません' }
      return sendPost(ctx, {
        url: writeUrl(),
        referer: boardUrl(ref.board),
        form: postForm(draft, { board: ref.board, subject: draft.subject }),
        confirmed: draft.confirmed,
        headers: POST_HEADERS,
      })
    },
  },
}

export default plugin
