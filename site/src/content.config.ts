import { defineCollection } from "astro:content";
import { docsLoader, i18nLoader } from "@astrojs/starlight/loaders";
import { docsSchema, i18nSchema } from "@astrojs/starlight/schema";
import { z } from "astro/zod";

const faqItem = z.object({
  question: z.string(),
  answer: z.string(),
});

export const collections = {
  docs: defineCollection({
    loader: docsLoader(),
    schema: docsSchema({
      extend: z.object({
        faqs: z.array(faqItem).optional(),
      }),
    }),
  }),
  // Starlight の UI 文言の追加分。en に無いキーは既定ロケール（ja）に
  // フォールバックするため、ここで英語を定義する（#995）。
  i18n: defineCollection({ loader: i18nLoader(), schema: i18nSchema() }),
};
