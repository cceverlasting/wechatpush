const MARKDOWN_LINK_RE = /\[[^\]]+\]\((https?:\/\/[^\s)]+)\)/g;
const PLAIN_URL_RE = /https?:\/\/[^\s\u3000<>"'）)】】]+/g;
const TRAILING_PUNCTUATION_RE = /[)\]}>）】》」』、，。！？；：,.!?;:]+$/u;

function uniqueUrls(urls: string[]) {
  return [...new Set(urls)];
}

export function trimTrailingPunctuation(value: string) {
  return value.replace(TRAILING_PUNCTUATION_RE, "");
}

export function extractUrlsFromText(text: string) {
  const markdownLinks = [...text.matchAll(MARKDOWN_LINK_RE)].map((match) => match[1]);
  const plainUrls = [...text.matchAll(PLAIN_URL_RE)].map((match) => match[0]);

  return uniqueUrls([...markdownLinks, ...plainUrls].map(trimTrailingPunctuation));
}

type PostNode = {
  href?: string;
  tag?: string;
  text?: string;
};

type PostContent = {
  content?: PostNode[][];
  title?: string;
};

export function extractUrlsFromPost(post: PostContent) {
  const urls: string[] = [];

  if (post.title) {
    urls.push(...extractUrlsFromText(post.title));
  }

  for (const paragraph of post.content ?? []) {
    for (const node of paragraph) {
      if (node.tag === "a" && typeof node.href === "string") {
        urls.push(node.href);
      }
      if (node.tag === "text" && typeof node.text === "string") {
        urls.push(...extractUrlsFromText(node.text));
      }
    }
  }

  return uniqueUrls(urls.map(trimTrailingPunctuation));
}

export function choosePrimaryUrl(urls: string[]) {
  const cleaned = uniqueUrls(urls.filter(Boolean));
  const wechat = cleaned.find((url) => url.startsWith("https://mp.weixin.qq.com/"));

  if (wechat) {
    return wechat;
  }

  const https = cleaned.find((url) => url.startsWith("https://"));
  if (https) {
    return https;
  }

  return cleaned[0];
}

export function normalizeCandidateUrl(value: string) {
  try {
    const url = new URL(value);
    return url.toString();
  } catch {
    return value;
  }
}
