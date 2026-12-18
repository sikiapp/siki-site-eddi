# エッヂ（bbs.eddibb.cc）サイトプラグイン（Siki）

Siki で [エッヂ](https://bbs.eddibb.cc/)（`bbs.eddibb.cc`）の板とスレッドを閲覧し、レスの書き込みとスレッドの作成をするためのサイトプラグインです。

> **注意**: サイトプラグインは Siki 本体と同じ権限で動作します。このプラグインが通信する先は `bbs.eddibb.cc` だけです。ファイル操作や子プロセスの起動はしません。

## 導入

Siki の「設定 › プラグイン › サイトプラグイン」の「登録一覧」から「エッヂ (bbs.eddibb.cc)」を導入します。

以前の Siki に内蔵されていたエッヂの対応は、このプラグインに置き換わりました。内蔵の対応で保存したログは、そのまま開けます（ホスト、板とスレッドのキー、レスの番号は内蔵と同じです）。

## 書き込むもの

書き込みは、利用者が Siki で書き込みの操作をしたときだけ行います。送る先と項目は次のとおりで、以前の内蔵の対応（Siki の 2ch 式の書き込み）と同じです。

| 操作 | 送る先 | 送る項目 |
| --- | --- | --- |
| レス | `POST https://bbs.eddibb.cc/test/bbs.cgi` | `submit=書き込む`、時刻（`time`。50〜80 秒前）、板（`bbs`）、スレッド（`key`）、名前（`FROM`）、メール（`mail`）、本文（`MESSAGE`） |
| スレッドの作成 | `POST https://bbs.eddibb.cc/test/bbs.cgi` | `submit=新規スレッド作成`、時刻、板、名前、メール、本文、題名（`subject`） |

- フォームは Shift_JIS で送ります。Shift_JIS にない文字は数値文字参照（`&#…;`）にし、`〜` と `～` は `&#12316;` にします。ヘッダーは `referer`（スレッドか板の URL）、`content-type: application/x-www-form-urlencoded`、`accept: */*`、`upgrade-insecure-requests: 1`、`accept-encoding: gzip, deflate, br` です。
- 応答の題名が「書きこみました」のときに、書き込めたものとします。`X-ResNum` ヘッダーのレスの番号を Siki に渡し、自分の書き込みの印に使います。
- 認証を求められたとき（「認証コード'…'を用いて、以下のURLから認証を行ってください」）は、その文を Siki の確認に表示します。表示された URL で認証を済ませてから、もう一度書き込みます。
- 「書き込み確認」のページが返ったときは Siki が確認を出し、確認のページの隠し項目（`<!-- 2ch_X:cookie -->` のとき）を、確認して書き込むときにいっしょに送ります（プラグインの保存領域に置き、書き込めたら消します）。
- エラーの本文はそのまま Siki のエラーとして表示します。

## 対応する URL

| URL | 開くもの |
| --- | --- |
| `https://bbs.eddibb.cc/<板>` | 板のスレッドの一覧 |
| `https://bbs.eddibb.cc/<板>/<スレッド>` | スレッド（`/<番号>` を付けるとそのレス） |
| `https://bbs.eddibb.cc/test/read.cgi/<板>/<スレッド>/` | スレッド |
| `https://bbs.eddibb.cc/test/read.cgi/<板>/<スレッド>/<番号>` | スレッドの指定したレス（`<番号>-<番号>` は先頭のレス） |
| `https://bbs.eddibb.cc/<板>/dat/<スレッド>.dat` | スレッド |

`test`、`api`、`assets`、`notices`、`terms`、`user`、`kako`、`dat` は板にしません。Siki がスレッドの URL を作るときは、以前の内蔵の対応と同じ `test/read.cgi` の形にします。

## 動作

- User-Agent は付けません（ワークスペースの読み取りの User-Agent を使います。以前の内蔵の対応と同じ）。
- 板名と名無しの名前は `SETTING.TXT` の `BBS_TITLE`、`BBS_NONAME_NAME` から読みます。スレッドの上限は 1000 です（以前の内蔵の対応と同じ）。
- 一覧は `subject-metadent.txt` から読み、タイトルの末尾の `[…★]` を、スレッドを立てた人の ID として分けます（Siki の板の「スレッドを立てた記者名」の列に表示されます）。読めなければ `subject.txt` から読みます。初めて開くスレッドには、Siki が一覧の立てた人を付けます。
- スレッドは `dat/<スレッド>.dat` を読みます。最初は全体を読み、dat のバイト数を Siki に覚えてもらいます（`ThreadPage.cursor`）。更新では、覚えたバイト数の 1 バイト前から `Range` で読み、そこが改行なら続きのレスだけを足します。改行でなければ全体を読み直します。新しいレスがなければ何も変えません。
- 板から落ちたスレッドは、サイトが移す先（`kako/…/<スレッド>.dat`）から読み、過去ログとして扱います。
- 名前の後ろの `(L20 xxxx-xxxx)` の `L20` は、レベルとして名前の横に表示します（NG の「レスのレベル」にも使えます）。識別子 `xxxx-xxxx` は Siki の 2ch 式の名前の処理（slip）で分けて表示します（`siki.thread.slip`）。
- 1 番のレスの本文が `!metadent:<種類> - configured` で始まるときは、本文の後ろに名前に何が表示されるか（`v` はレベル、`vv` は識別子、`vvv` は両方）を書き足します。
- エッヂ板（`liveedge`）のスレッドは、立ってから 12 時間で消えるものとして、その時刻を Siki のスレッドの期限に表示します。
- `&#39;` は `'` にし、Shift_JIS として読めない文字は本文から取り除きます（以前の内蔵の対応と同じ）。

以上の読み取りと書き込みには、SDK の 2ch 互換の部品（`@romtenma/siki-site-plugin-sdk/bbs2ch`）を使っています。

### 内蔵の対応から変わったこと

- 一覧の取得方法（板のページの HTML か `subject.txt`）を選ぶ設定はなくなりました。立てた人の ID が付く `subject-metadent.txt` を使います。
- 名前の `L20` は、ニックネームではなくレベルとして表示するようになりました。内蔵の対応で保存したレスは、以前のままニックネームとして表示されます。
- 識別子の後半が 4 文字に満たない古い名前（2025 年 11 月より前）は、識別子ではなく名前の印として表示されます。
- `!metadent` の説明が、サイトの表示どおりになりました（内蔵では `v` と `vv` の説明が逆でした）。

## 開発

Node.js 20 以降が必要です。

| コマンド | 内容 |
| --- | --- |
| `npm test` | `test/` の試験を実行します。サイトと同じ形の応答を試験の中で作り、ネットワークには接続しません。 |
| `npm run typecheck` | TypeScript の型を検査します。 |
| `npm run build` | `dist/index.js` を作ります。 |
| `npm run validate` | ビルドしたうえで、package.json と `dist/index.js` を Siki と同じ規則で検査します。 |
| `npm run pack` | 配布用の `release/eddi-<version>.siki-site.zip` を作り、SHA-256 を表示します。 |

`v1.0.0` のようなタグを push すると、GitHub Actions（`release.yml`）が zip を作って Release に添付します。新しい版は、登録一覧（[sikiapp/siki-site-plugins](https://github.com/sikiapp/siki-site-plugins)）の `index.json` の `versions` に追加します。書き込みの宣言（`siki.post`）を変えたときは、登録一覧の `post` も合わせます。

SDK は npm の [`@romtenma/siki-site-plugin-sdk`](https://www.npmjs.com/package/@romtenma/siki-site-plugin-sdk) を使います。2ch 互換の部品（`@romtenma/siki-site-plugin-sdk/bbs2ch`）と、その書き込みに追加のヘッダーを渡せる版（`BbsPost.headers`）の SDK が要ります。

## ライセンス

MIT
