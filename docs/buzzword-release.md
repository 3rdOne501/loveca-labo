# ラブカ流行語大賞 — Firebase の公開設定

対象プロジェクト: `loveca-labo`。公開サイト: [ラブカ流行語大賞](https://buzzword-award.apps.grok.bot)。

1. [Firebase Authentication](https://console.firebase.google.com/project/loveca-labo/authentication/providers) で Google を有効にし、承認済みドメインに `buzzword-award.apps.grok.bot` を追加する。
2. 主催者にする Google アカウントでサイトにログインする。[Authentication のユーザー一覧](https://console.firebase.google.com/project/loveca-labo/authentication/users) から、そのアカウントの **Firebase UID** を確認する。
3. [Cloud Firestore](https://console.firebase.google.com/project/loveca-labo/firestore/data) の `buzzwordHosts` コレクションにドキュメント `2026` を作り、文字列フィールド `uid` にその UID を登録する。クライアントからこの文書は作成・変更できない。
4. 既存データがある場合は切り替え前にバックアップ・移行する。公開投稿は `buzzwordEntries`、本人の所有一覧と票は `buzzwordMembers` 配下に分離する。票から集計を再構築し、`buzzwordAward/2026` に旧フィールド `hostUid` があれば除去する。投票段階は維持する。データがない場合は `buzzwordAward/2026` を作成しなくても一次投票から始まる。
5. 本番の他機能のルールとの整合を確認し、この版の [`firestore.rules`](../firestore.rules) を `firebase deploy --only firestore:rules --project loveca-labo` で反映する。
6. [主催者画面](https://buzzword-award.apps.grok.bot/?host=1) で主催者操作が表示され、別アカウントでは表示されないことを確認する。公開URLをSNSに載せる前に、公開URLでログイン・投稿・投票が保存できることも確認する。
