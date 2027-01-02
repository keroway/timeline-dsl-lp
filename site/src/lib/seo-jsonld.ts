import type { Locale } from "../i18n";

const ORGANIZATION_ID = "#organization";
const WEBSITE_NAME = "Timeline DSL";
const GITHUB_URL = "https://github.com/keroway/timeline-dsl";

type JsonLdNode = Record<string, unknown>;

function absolute(siteUrl: URL, path: string): string {
  return new URL(path, siteUrl).toString();
}

export function organizationLd(siteUrl: URL): JsonLdNode {
  return {
    "@type": "Organization",
    "@id": ORGANIZATION_ID,
    name: WEBSITE_NAME,
    url: siteUrl.toString().replace(/\/$/, ""),
    logo: absolute(siteUrl, "/icon.svg"),
    sameAs: [GITHUB_URL],
  };
}

export function webPageLd(input: {
  siteUrl: URL;
  pathname: string;
  title: string;
  description: string;
  locale: Locale;
}): JsonLdNode {
  return {
    "@type": "WebPage",
    url: absolute(input.siteUrl, input.pathname),
    name: input.title,
    description: input.description,
    inLanguage: input.locale === "en" ? "en" : "ja",
    isPartOf: { "@id": ORGANIZATION_ID },
  };
}

export function softwareApplicationLd(
  siteUrl: URL,
  locale: Locale
): JsonLdNode {
  const description =
    locale === "en"
      ? "Author validated timelines with a plain-text DSL and render them to SVG via CLI or browser."
      : "プレーンテキストの DSL で年表を記述し、CLI / ブラウザから SVG にレンダリングできるツールです。";
  return {
    "@type": "SoftwareApplication",
    name: WEBSITE_NAME,
    url: siteUrl.toString().replace(/\/$/, ""),
    applicationCategory: "DeveloperApplication",
    operatingSystem: "macOS, Linux, Windows",
    description,
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    publisher: { "@id": ORGANIZATION_ID },
  };
}

export type BreadcrumbItem = {
  name: string;
  url: string;
};

export function breadcrumbLd(
  items: BreadcrumbItem[],
  siteUrl: URL
): JsonLdNode {
  return {
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: absolute(siteUrl, item.url),
    })),
  };
}

export type ChangelogRelease = {
  name: string;
  tagName: string;
  publishedAt: string;
  url: string;
  body: string;
};

/**
 * 下線の強調 1 組。語中と `/` の直後は識別子・URL とみなし、空行はまたがない。
 * 内側に別の開き記号がある組は一致しないので、繰り返し適用して内側から外す。
 */
const UNDERSCORE_EMPHASIS =
  /(?<![\p{L}\p{N}_/])(_{1,3})(?=[^\s_])((?:(?!(?<![\p{L}\p{N}_/])_+[^\s_]|\n[ \t]*\r?\n)[\s\S])+?)(?<=[^\s_])\1(?![\p{L}\p{N}_/])/gu;

function stripUnderscoreEmphasis(text: string): string {
  const stripped = text.replace(UNDERSCORE_EMPHASIS, "$2");
  return stripped === text ? text : stripUnderscoreEmphasis(stripped);
}

/** 同じ長さのバッククォートで閉じるインラインコード 1 組。空行はまたがない。 */
const INLINE_CODE =
  /(?<!`)(`+)(?!`)((?:(?!\n[ \t]*\r?\n)[\s\S])+?)(?<!`)\1(?!`)/g;

/**
 * Markdown 本文から description 用のプレーンテキスト断片を作る（コードブロック・記号を落とす）。
 * インラインコードは囲みだけ外し、中身は記号除去の対象にしない。
 */
function plainSnippet(markdown: string, max = 320): string {
  // `-` と `_` は URL や識別子にも現れるので、Markdown 構文の位置でだけ除去する。
  const blocks = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^[ \t]*(?:>[ \t]*)+/gm, "") // 引用記号（以降の行頭判定より先に外す）
    .replace(/^(?=.*-)[ \t|:-]+$/gm, "") // 水平線・表の区切り行
    .replace(/^[ \t]*(?:_[ \t]*){3,}$/gm, "") // 水平線
    .replace(/^[ \t]*(?:[-+*][ \t]+)+/gm, ""); // リスト記号（入れ子を含む）
  // 本文に無い私用領域の文字で挟んだ番号へ退避し、記号を落とした後で戻す。
  let mark = "\uE000";
  while (blocks.includes(mark)) {
    mark = String.fromCharCode(mark.charCodeAt(0) + 1);
  }
  const codes: string[] = [];
  const masked = blocks.replace(
    INLINE_CODE,
    (_, _fence, code: string) => `${mark}${codes.push(code) - 1}${mark}`
  );
  const text = stripUnderscoreEmphasis(masked)
    .replace(/[#>*~`[\]()|]/g, " ")
    .replace(
      new RegExp(`${mark}(\\d+)${mark}`, "g"),
      (_, index) => codes[Number(index)] ?? ""
    )
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;
}

export function changelogLd(input: {
  siteUrl: URL;
  pathname: string;
  locale: Locale;
  releases: ChangelogRelease[];
}): JsonLdNode {
  const lang = input.locale === "en" ? "en" : "ja";
  const pageUrl = absolute(input.siteUrl, input.pathname);
  return {
    "@type": "CollectionPage",
    url: pageUrl,
    mainEntityOfPage: pageUrl,
    inLanguage: lang,
    isPartOf: { "@id": ORGANIZATION_ID },
    hasPart: input.releases.map((release) => {
      const description = plainSnippet(release.body ?? "");
      return {
        "@type": "Article",
        name: release.name || release.tagName,
        datePublished: release.publishedAt,
        url: release.url,
        inLanguage: lang,
        ...(description ? { description } : {}),
      };
    }),
  };
}

export type ItemListEntry = {
  name: string;
  description?: string;
};

export function itemListLd(input: {
  siteUrl: URL;
  pathname: string;
  locale: Locale;
  name: string;
  description: string;
  items: ItemListEntry[];
}): JsonLdNode {
  const lang = input.locale === "en" ? "en" : "ja";
  const pageUrl = absolute(input.siteUrl, input.pathname);
  return {
    "@type": "ItemList",
    name: input.name,
    description: input.description,
    url: pageUrl,
    mainEntityOfPage: pageUrl,
    inLanguage: lang,
    isPartOf: { "@id": ORGANIZATION_ID },
    itemListElement: input.items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      ...(item.description ? { description: item.description } : {}),
    })),
  };
}

export type FaqItem = {
  question: string;
  answer: string;
};

export function faqPageLd(input: {
  siteUrl: URL;
  pathname: string;
  locale: Locale;
  faqs: FaqItem[];
}): JsonLdNode {
  const lang = input.locale === "en" ? "en" : "ja";
  const pageUrl = absolute(input.siteUrl, input.pathname);
  return {
    "@type": "FAQPage",
    url: pageUrl,
    mainEntityOfPage: pageUrl,
    inLanguage: lang,
    isPartOf: { "@id": ORGANIZATION_ID },
    mainEntity: input.faqs.map((faq) => ({
      "@type": "Question",
      name: faq.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: faq.answer,
      },
    })),
  };
}

/**
 * `<script type="application/ld+json">` へ set:html で埋め込まれるため、
 * `<` を Unicode エスケープして `</script>` による script 脱出を防ぐ。
 * JSON.parse で元の値に復元できる。
 */
export function graphLd(nodes: JsonLdNode[]): string {
  return JSON.stringify({
    "@context": "https://schema.org",
    "@graph": nodes,
  }).replace(/</g, "\\u003c");
}
