import { defineEcConfig } from "@astrojs/starlight/expressive-code";
import tdslGrammar from "./src/lib/tdsl.tmLanguage.json" with { type: "json" };

// Copy ボタンの文言はここで上書きしない。Starlight が自身の UI 文言で上書きするため
// 効かない。英語は src/content/i18n/en.json で定義する（#995）。
export default defineEcConfig({
  shiki: {
    langs: [tdslGrammar],
  },
});
