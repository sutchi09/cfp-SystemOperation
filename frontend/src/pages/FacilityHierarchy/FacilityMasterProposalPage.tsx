export default function FacilityMasterProposalPage() {
  return (
    <div style={{ maxWidth: 1200, margin: "0 auto", padding: 16 }}>
      <h1 style={{ margin: "0 0 8px", fontSize: 28, fontWeight: 800, color: "#1f2a44" }}>【提案】マスタ管理画面の改善案</h1>
      <p style={{ margin: "0 0 16px", color: "#4b5d82", fontSize: 14 }}>
        現在の要件（稼働中/計画、工場単位の期限管理、計画2世代、通知、一括操作）を踏まえると、
        画面責務をさらに分割した方が運用時の誤操作を減らせます。
      </p>
      <section style={{ background: "#fff", border: "1px solid #dce5f8", borderRadius: 12, padding: 14, marginBottom: 12 }}>
        <h2 style={{ margin: "0 0 8px", fontSize: 20, color: "#223252" }}>提案1: 画面を3分割</h2>
        <ol style={{ margin: 0, paddingLeft: 18, color: "#304363", lineHeight: 1.7 }}>
          <li>【稼働中】工場マスタ管理: 現在有効な設定のみ編集</li>
          <li>【計画】工場マスタ管理: 将来計画（工場単位2件まで）作成/比較/調整</li>
          <li>【通知】期限アラート: 7日以内期限切れ / 計画未登録の一覧</li>
        </ol>
      </section>
      <section style={{ background: "#fff", border: "1px solid #dce5f8", borderRadius: 12, padding: 14, marginBottom: 12 }}>
        <h2 style={{ margin: "0 0 8px", fontSize: 20, color: "#223252" }}>提案2: 操作導線の固定</h2>
        <ul style={{ margin: 0, paddingLeft: 18, color: "#304363", lineHeight: 1.7 }}>
          <li>工場選択を最上段に固定し、工場未選択時は更新系ボタンを無効化</li>
          <li>稼働中の期間延長は工場選択時のみ表示（実装済）</li>
          <li>計画作成時は「コピー作成」をデフォルトON（実装済）</li>
        </ul>
      </section>
      <section style={{ background: "#fff", border: "1px solid #dce5f8", borderRadius: 12, padding: 14 }}>
        <h2 style={{ margin: "0 0 8px", fontSize: 20, color: "#223252" }}>提案3: 通知専用画面（次段階）</h2>
        <p style={{ margin: 0, color: "#304363", lineHeight: 1.7 }}>
          通知の優先度や対応状況（未対応/対応済み）を持つ場合、稼働中画面内のメッセージだけでは足りません。
          次段階で【通知】画面を追加し、施設ごとの期限リスクを一覧管理する構成を推奨します。
        </p>
      </section>
    </div>
  );
}

