import * as cheerio from "cheerio";

import { choosePrimaryUrl, extractUrlsFromPost, extractUrlsFromText, normalizeCandidateUrl } from "@/lib/article/extract-url";
import type { ArticlePreflightResult, NormalizedFeishuMessage, RunArticlePreflightOptions } from "@/lib/types";
import { assertSafeUrl } from "@/lib/utils/ssrf";

function isLikelyArticleText(text: string) {
  const trimmed = text.trim();
  if (trimmed.length >= 200) {
    return true;
  }

  const sentenceBreaks = (trimmed.match(/[。！？!?]/g) ?? []).length;
  if (sentenceBreaks >= 3) {
    return true;
  }

  const paragraphs = trimmed
    .split(/\n+/)
    .map((part) => part.trim())
    .filter(Boolean);

  return paragraphs.length >= 2 && trimmed.length >= 120;
}

function parseMetadata(html: string) {
  const $ = cheerio.load(html);
  const title =
    $('meta[property="og:title"]').attr("content")?.trim() ||
    $("title").text().trim() ||
    undefined;
  const description =
    $('meta[property="og:description"]').attr("content")?.trim() ||
    $('meta[name="description"]').attr("content")?.trim() ||
    undefined;

  const articleSelectors = [
    "article",
    '[role="main"]',
    ".rich_media_content",
    "#js_content",
    "main",
  ];

  let text = "";
  for (const selector of articleSelectors) {
    const content = $(selector).text().replace(/\s+/g, " ").trim();
    if (content.length > text.length) {
      text = content;
    }
  }

  return {
    description,
    text,
    title,
  };
}

async function fetchPreview(url: string, options: RunArticlePreflightOptions) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);

  try {
    let currentUrl = url;
    let redirects = 0;

    while (redirects <= (options.maxRedirects ?? 3)) {
      assertSafeUrl(currentUrl);

      const response = await fetch(currentUrl, {
        headers: {
          "user-agent": "feishu-ai-reader/0.1",
        },
        redirect: "manual",
        signal: controller.signal,
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) {
          return {
            contentType: response.headers.get("content-type"),
            finalUrl: currentUrl,
            responseText: "",
            status: response.status,
          };
        }

        currentUrl = new URL(location, currentUrl).toString();
        redirects += 1;
        continue;
      }

      const contentType = response.headers.get("content-type");
      const buffer = await response.arrayBuffer();
      const maxBytes = options.maxBytes ?? 512 * 1024;
      const responseText = Buffer.from(buffer.slice(0, maxBytes)).toString("utf8");

      return {
        contentType,
        finalUrl: currentUrl,
        responseText,
        status: response.status,
      };
    }

    throw new Error("redirect_limit_exceeded");
  } finally {
    clearTimeout(timer);
  }
}

export async function runArticlePreflight(
  msg: NormalizedFeishuMessage,
  options: RunArticlePreflightOptions,
): Promise<ArticlePreflightResult> {
  const urls =
    msg.messageType === "post" && msg.contentObject && typeof msg.contentObject === "object"
      ? extractUrlsFromPost(msg.contentObject as { content?: []; title?: string })
      : extractUrlsFromText(msg.plainText);

  const primaryUrl = choosePrimaryUrl(urls);

  if (!primaryUrl) {
    if (isLikelyArticleText(msg.plainText)) {
      return {
        extractionStatus: "ok",
        reason: "text_input",
      };
    }

    return {
      extractionStatus: "failed",
      reason: "no_url_or_article_text",
    };
  }

  const normalizedUrl = normalizeCandidateUrl(primaryUrl);
  assertSafeUrl(normalizedUrl);

  const preview = await fetchPreview(normalizedUrl, options);
  const contentType = preview.contentType?.toLowerCase() ?? "";

  if (preview.status >= 400) {
    return {
      extractionStatus: "failed",
      normalizedUrl,
      reason: `http_${preview.status}`,
      url: primaryUrl,
    };
  }

  if (!contentType.includes("text/html") && !contentType.includes("text/plain")) {
    return {
      extractionStatus: "failed",
      normalizedUrl,
      reason: "unsupported_content_type",
      url: primaryUrl,
    };
  }

  const metadata = parseMetadata(preview.responseText);
  if (metadata.text.length >= 180) {
    return {
      description: metadata.description,
      extractionStatus: "ok",
      normalizedUrl: preview.finalUrl,
      title: metadata.title,
      url: primaryUrl,
    };
  }

  if (metadata.title || metadata.description) {
    return {
      description: metadata.description,
      extractionStatus: "metadata_only",
      normalizedUrl: preview.finalUrl,
      reason: "metadata_only",
      title: metadata.title,
      url: primaryUrl,
    };
  }

  return {
    extractionStatus: "failed",
    normalizedUrl: preview.finalUrl,
    reason: "unreadable_content",
    url: primaryUrl,
  };
}
