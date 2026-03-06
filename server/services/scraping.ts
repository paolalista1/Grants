import path from "path";
import fs from "fs";
import * as cheerio from "cheerio";

export async function extractTextFromFile(filePath: string, filename: string): Promise<string> {
  const ext = path.extname(filename).toLowerCase();
  try {
    if (ext === ".pdf") {
      const { PDFParse } = await import("pdf-parse");
      const buffer = fs.readFileSync(filePath);
      const uint8 = new Uint8Array(buffer);
      const parser = new PDFParse(uint8) as any;
      await parser.load();
      const result = await parser.getText();
      const text = (typeof result === "string" ? result : result?.text) || "";
      if (!text.trim() || text.trim().length < 10) {
        console.warn(`PDF "${filename}" produced minimal text (${text.length} chars) - may be scanned/image-based`);
      }
      return text;
    }
    if (ext === ".docx" || ext === ".doc") {
      const mammoth = await import("mammoth");
      const result = await mammoth.extractRawText({ path: filePath });
      return result.value;
    }
    if (ext === ".txt" || ext === ".csv") {
      return fs.readFileSync(filePath, "utf-8");
    }
    if (ext === ".xls" || ext === ".xlsx") {
      try {
        const XLSX = await import("xlsx");
        const workbook = XLSX.readFile(filePath);
        let allText = "";
        for (const sheetName of workbook.SheetNames) {
          const sheet = workbook.Sheets[sheetName];
          const csv = XLSX.utils.sheet_to_csv(sheet);
          allText += `\n--- Sheet: ${sheetName} ---\n${csv}`;
        }
        return allText;
      } catch {
        console.warn(`xlsx module not available for ${filename}`);
        return "";
      }
    }
    return "";
  } catch (e: any) {
    console.error(`Error extracting text from ${filename}:`, e.message || e);
    return "";
  }
}

async function scrapeWebsitePage(pageUrl: string): Promise<string> {
  try {
    const res = await fetch(pageUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; GrantFlow/1.0; nonprofit profile builder)",
        "Accept": "text/html,application/xhtml+xml",
      },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return "";
    const html = await res.text();
    const $ = cheerio.load(html);
    $("script, style, nav, footer, iframe, noscript, header").remove();
    return $("body").text().replace(/\s+/g, " ").trim();
  } catch {
    return "";
  }
}

export interface WebsiteScrapedData {
  title: string;
  metaDescription: string;
  pages: Array<{ path: string; snippet: string }>;
  scrapedAt: string;
}

export interface WebsiteScrapeResult {
  text: string;
  data: WebsiteScrapedData;
}

export async function scrapeWebsite(url: string): Promise<WebsiteScrapeResult> {
  try {
    let normalizedUrl = url.trim();
    if (!normalizedUrl.startsWith("http")) normalizedUrl = "https://" + normalizedUrl;
    if (normalizedUrl.endsWith("/")) normalizedUrl = normalizedUrl.slice(0, -1);

    const mainHtml = await (async () => {
      const res = await fetch(normalizedUrl, {
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; GrantFlow/1.0; nonprofit profile builder)",
          "Accept": "text/html,application/xhtml+xml",
        },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) return "";
      return res.text();
    })();

    if (!mainHtml) return { text: "", data: { title: "", metaDescription: "", pages: [], scrapedAt: new Date().toISOString() } };
    const $ = cheerio.load(mainHtml);

    const metaDescription = $('meta[name="description"]').attr("content") || "";
    const ogDescription = $('meta[property="og:description"]').attr("content") || "";
    const title = $("title").text().trim();

    $("script, style, nav, footer, iframe, noscript, header").remove();
    const bodyText = $("body").text().replace(/\s+/g, " ").trim().slice(0, 25000);

    const scrapedPages: Array<{ path: string; snippet: string }> = [
      { path: "/", snippet: bodyText.slice(0, 500) },
    ];

    const siteLinks: string[] = [];
    $("a[href]").each((_, el) => {
      const href = $(el).attr("href") || "";
      if (href.startsWith("/") && !href.startsWith("//") && href.length > 1) {
        siteLinks.push(href.split("?")[0].split("#")[0]);
      }
    });
    const uniqueLinks = Array.from(new Set(siteLinks));

    const priorityPaths = [
      "/about", "/about-us", "/about-lucy", "/our-mission", "/mission",
      "/our-story", "/who-we-are", "/what-we-do", "/programs",
      "/boater-safety", "/advocacy-legislation", "/advocacy",
      "/blu-crew", "/scholarship", "/impact", "/team", "/our-team",
      "/services", "/initiatives", "/legacy-donor-program",
    ];

    const pagesToScrape: string[] = [];
    for (const p of priorityPaths) {
      const found = uniqueLinks.find(l => l === p || l.startsWith(p + "/"));
      if (found && !pagesToScrape.includes(found)) pagesToScrape.push(found);
    }
    for (const l of uniqueLinks) {
      if (!pagesToScrape.includes(l) && pagesToScrape.length < 10) {
        const skip = ["/cart", "/shop", "/login", "/signup", "/search", "/privacy", "/terms", "/contact"];
        if (!skip.some(s => l.startsWith(s))) pagesToScrape.push(l);
      }
    }

    const subpageResults = await Promise.allSettled(
      pagesToScrape.slice(0, 10).map(async (pagePath) => {
        const subUrl = new URL(pagePath, normalizedUrl).href;
        const text = await scrapeWebsitePage(subUrl);
        if (text.length > 200) {
          scrapedPages.push({ path: pagePath, snippet: text.slice(0, 500) });
          return `\n\n--- PAGE: ${pagePath} ---\n${text.slice(0, 15000)}`;
        }
        return "";
      })
    );

    let subpageTexts = "";
    for (const r of subpageResults) {
      if (r.status === "fulfilled" && r.value) subpageTexts += r.value;
    }

    const fullText = [
      `WEBSITE TITLE: ${title}`,
      `META DESCRIPTION: ${metaDescription}`,
      `OG DESCRIPTION: ${ogDescription}`,
      `MAIN PAGE CONTENT:\n${bodyText}`,
      subpageTexts ? `SUBPAGE CONTENT:${subpageTexts}` : "",
    ].filter(Boolean).join("\n\n");

    return {
      text: fullText,
      data: {
        title,
        metaDescription: metaDescription || ogDescription,
        pages: scrapedPages,
        scrapedAt: new Date().toISOString(),
      },
    };
  } catch (e: any) {
    console.error("Website scrape error:", e.message);
    return { text: "", data: { title: "", metaDescription: "", pages: [], scrapedAt: new Date().toISOString() } };
  }
}

interface InstagramPost {
  caption: string;
  timestamp: string;
  likes: number | null;
  comments: number | null;
  type: string;
  shortcode: string;
}

export interface InstagramData {
  handle: string;
  bio: string | null;
  followerCount: number | null;
  followingCount: number | null;
  postCount: number | null;
  profileName: string | null;
  recentPosts: InstagramPost[];
  scrapedAt: string;
}

function parseInstagramHandle(urlOrHandle: string): string {
  let handle = urlOrHandle.trim();
  if (handle.includes("instagram.com")) {
    const match = handle.match(/instagram\.com\/([^\/\?]+)/);
    if (match) handle = match[1];
  }
  return handle.replace(/^@/, "").replace(/\/$/, "");
}

function parseFollowerCount(text: string): number | null {
  const match = text.match(/([\d,.]+[KkMm]?)\s*Followers/i);
  if (!match) return null;
  let val = match[1].replace(/,/g, "");
  if (val.match(/[Kk]$/)) return Math.round(parseFloat(val) * 1000);
  if (val.match(/[Mm]$/)) return Math.round(parseFloat(val) * 1000000);
  return parseInt(val, 10) || null;
}

function parseFollowingCount(text: string): number | null {
  const match = text.match(/([\d,.]+[KkMm]?)\s*Following/i);
  if (!match) return null;
  let val = match[1].replace(/,/g, "");
  if (val.match(/[Kk]$/)) return Math.round(parseFloat(val) * 1000);
  if (val.match(/[Mm]$/)) return Math.round(parseFloat(val) * 1000000);
  return parseInt(val, 10) || null;
}

function parsePostCount(text: string): number | null {
  const match = text.match(/([\d,.]+[KkMm]?)\s*Posts/i);
  if (!match) return null;
  let val = match[1].replace(/,/g, "");
  return parseInt(val, 10) || null;
}

async function scrapeInstagramGraphQL(handle: string): Promise<InstagramData | null> {
  try {
    const { execSync } = await import("child_process");
    const url = `https://i.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(handle)}`;
    const curlCmd = `curl -s --max-time 15 "${url}" -H "User-Agent: Instagram 76.0.0.15.395 Android (24/7.0; 640dpi; 1440x2560; samsung; SM-G930F; herolte; samsungexynos8890; en_US; 138226743)" -H "X-IG-App-ID: 936619743392459"`;

    let rawJson: string;
    try {
      rawJson = execSync(curlCmd, { timeout: 20000, encoding: "utf8", maxBuffer: 5 * 1024 * 1024 });
    } catch (curlErr: any) {
      console.log(`Instagram curl failed for @${handle}: ${curlErr.message}`);
      return null;
    }

    if (!rawJson || rawJson.trim().length === 0) {
      console.log(`Instagram returned empty response for @${handle}`);
      return null;
    }

    const data = JSON.parse(rawJson);
    const user = data?.data?.user;
    if (!user) return null;

    const posts: InstagramPost[] = [];
    const edges = user.edge_owner_to_timeline_media?.edges || [];
    for (const edge of edges.slice(0, 5)) {
      const node = edge.node;
      const captionEdges = node.edge_media_to_caption?.edges || [];
      const caption = captionEdges[0]?.node?.text || "";
      if (!caption) continue;
      posts.push({
        caption,
        timestamp: node.taken_at_timestamp ? new Date(node.taken_at_timestamp * 1000).toISOString() : "",
        likes: node.edge_liked_by?.count ?? node.edge_media_preview_like?.count ?? null,
        comments: node.edge_media_to_comment?.count ?? null,
        type: node.is_video ? "video" : (node.edge_sidecar_to_children ? "carousel" : "image"),
        shortcode: node.shortcode || "",
      });
    }

    return {
      handle,
      bio: user.biography || null,
      followerCount: user.edge_followed_by?.count ?? null,
      followingCount: user.edge_follow?.count ?? null,
      postCount: user.edge_owner_to_timeline_media?.count ?? null,
      profileName: user.full_name || null,
      recentPosts: posts,
      scrapedAt: new Date().toISOString(),
    };
  } catch (e: any) {
    console.log(`Instagram GraphQL scrape failed for @${handle}: ${e.message}`);
    return null;
  }
}

async function scrapeInstagramHTML(handle: string): Promise<InstagramData> {
  const profileUrl = `https://www.instagram.com/${handle}/`;
  const result: InstagramData = {
    handle,
    bio: null,
    followerCount: null,
    followingCount: null,
    postCount: null,
    profileName: null,
    recentPosts: [],
    scrapedAt: new Date().toISOString(),
  };

  try {
    const res = await fetch(profileUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "Sec-Fetch-Site": "none",
        "Sec-Fetch-Mode": "navigate",
      },
      signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) return result;
    const html = await res.text();
    const $ = cheerio.load(html);

    const ogDescription = $('meta[property="og:description"]').attr("content") || "";
    const ogTitle = $('meta[property="og:title"]').attr("content") || "";
    const metaDescription = $('meta[name="description"]').attr("content") || "";
    const combinedMeta = ogDescription + " " + metaDescription;

    result.followerCount = parseFollowerCount(combinedMeta);
    result.followingCount = parseFollowingCount(combinedMeta);
    result.postCount = parsePostCount(combinedMeta);

    if (ogTitle) {
      const titleMatch = ogTitle.match(/^(.+?)\s*\(@/);
      if (titleMatch) result.profileName = titleMatch[1].trim();
    }

    const bioMatch = combinedMeta.match(/on Instagram:\s*["""](.+?)["""]$/s) ||
                     combinedMeta.match(/on Instagram:\s*["""](.+)/s);
    if (bioMatch) {
      result.bio = bioMatch[1].replace(/["""]$/, "").trim();
    }

    const jsonLdScripts = $('script[type="application/ld+json"]').map((_, el) => $(el).html()).get();
    for (const script of jsonLdScripts) {
      try {
        const data = JSON.parse(script || "");
        if (data.description && !result.bio) result.bio = data.description;
        if (data.name && !result.profileName) result.profileName = data.name;
      } catch {}
    }

    const scripts = $("script").map((_, el) => $(el).html()).get();
    for (const script of scripts) {
      if (!script) continue;
      try {
        if (script.includes("window._sharedData")) {
          const jsonStr = script.split("window._sharedData = ")[1]?.split(";</script>")[0]?.split(";")[0];
          if (jsonStr) {
            const sharedData = JSON.parse(jsonStr);
            const userData = sharedData?.entry_data?.ProfilePage?.[0]?.graphql?.user;
            if (userData) {
              result.bio = userData.biography || result.bio;
              result.followerCount = userData.edge_followed_by?.count ?? result.followerCount;
              result.followingCount = userData.edge_follow?.count ?? result.followingCount;
              result.postCount = userData.edge_owner_to_timeline_media?.count ?? result.postCount;
              result.profileName = userData.full_name || result.profileName;

              const edges = userData.edge_owner_to_timeline_media?.edges || [];
              for (const edge of edges.slice(0, 5)) {
                const node = edge.node;
                const captionEdges = node.edge_media_to_caption?.edges || [];
                const caption = captionEdges[0]?.node?.text || "";
                if (!caption) continue;
                result.recentPosts.push({
                  caption,
                  timestamp: node.taken_at_timestamp ? new Date(node.taken_at_timestamp * 1000).toISOString() : "",
                  likes: node.edge_liked_by?.count ?? null,
                  comments: node.edge_media_to_comment?.count ?? null,
                  type: node.is_video ? "video" : "image",
                  shortcode: node.shortcode || "",
                });
              }
            }
          }
        }

        if (script.includes("xdt_api__v1__feed__user_timeline_graphql_connection")) {
          const jsonMatch = script.match(/\{.*"xdt_api__v1__feed__user_timeline_graphql_connection".*\}/s);
          if (jsonMatch) {
            const feedData = JSON.parse(jsonMatch[0]);
            const edges = feedData?.xdt_api__v1__feed__user_timeline_graphql_connection?.edges || [];
            if (edges.length > 0 && result.recentPosts.length === 0) {
              for (const edge of edges.slice(0, 5)) {
                const node = edge.node;
                const caption = node.caption?.text || "";
                if (!caption) continue;
                result.recentPosts.push({
                  caption,
                  timestamp: node.taken_at ? new Date(node.taken_at * 1000).toISOString() : "",
                  likes: node.like_count ?? null,
                  comments: node.comment_count ?? null,
                  type: node.media_type === 2 ? "video" : (node.carousel_media ? "carousel" : "image"),
                  shortcode: node.code || "",
                });
              }
            }
          }
        }
      } catch {}
    }
  } catch (e: any) {
    console.error("Instagram HTML scrape error:", e.message);
  }

  return result;
}

export async function scrapeInstagram(urlOrHandle: string): Promise<{ text: string; data: InstagramData }> {
  const handle = parseInstagramHandle(urlOrHandle);
  if (!handle) {
    return {
      text: `Instagram handle provided but could not be parsed: ${urlOrHandle}`,
      data: { handle: "", bio: null, followerCount: null, followingCount: null, postCount: null, profileName: null, recentPosts: [], scrapedAt: new Date().toISOString() },
    };
  }

  let igData = await scrapeInstagramGraphQL(handle);
  if (!igData || (!igData.bio && igData.recentPosts.length === 0)) {
    console.log(`GraphQL failed or empty for @${handle}, falling back to HTML scraping`);
    const htmlData = await scrapeInstagramHTML(handle);
    if (igData && igData.bio) {
      htmlData.bio = igData.bio;
      htmlData.followerCount = igData.followerCount ?? htmlData.followerCount;
      htmlData.followingCount = igData.followingCount ?? htmlData.followingCount;
      htmlData.postCount = igData.postCount ?? htmlData.postCount;
      htmlData.profileName = igData.profileName ?? htmlData.profileName;
    }
    igData = htmlData;
  }

  const textParts = [`INSTAGRAM PROFILE: @${handle}`];
  if (igData.profileName) textParts.push(`PROFILE NAME: ${igData.profileName}`);
  if (igData.bio) textParts.push(`BIO: ${igData.bio}`);
  if (igData.followerCount !== null) textParts.push(`FOLLOWERS: ${igData.followerCount.toLocaleString()}`);
  if (igData.followingCount !== null) textParts.push(`FOLLOWING: ${igData.followingCount.toLocaleString()}`);
  if (igData.postCount !== null) textParts.push(`TOTAL POSTS: ${igData.postCount.toLocaleString()}`);

  if (igData.recentPosts.length > 0) {
    textParts.push(`\n--- RECENT POSTS (last ${igData.recentPosts.length}) ---`);
    for (let i = 0; i < igData.recentPosts.length; i++) {
      const post = igData.recentPosts[i];
      const date = post.timestamp ? new Date(post.timestamp).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }) : "Unknown date";
      textParts.push(`\nPOST ${i + 1} (${date}):`);
      textParts.push(`CAPTION: ${post.caption}`);
      const engagement = [];
      if (post.likes !== null) engagement.push(`${post.likes.toLocaleString()} likes`);
      if (post.comments !== null) engagement.push(`${post.comments.toLocaleString()} comments`);
      if (engagement.length > 0) textParts.push(`ENGAGEMENT: ${engagement.join(", ")}`);
    }
  }

  return { text: textParts.join("\n"), data: igData };
}

export async function scrapeGrantPage(url: string): Promise<{content: string; title: string} | null> {
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml",
      },
      signal: AbortSignal.timeout(15000),
      redirect: "follow",
    });
    if (!res.ok) return null;
    const contentType = res.headers.get("content-type") || "";
    if (!contentType.includes("text/html")) return null;
    const html = await res.text();
    const $ = cheerio.load(html);
    $("script, style, nav, footer, header, iframe, noscript").remove();
    const title = $("title").text().trim() || $("h1").first().text().trim();
    const content = $("main, article, .content, #content, .entry-content, body")
      .first()
      .text()
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 5000);
    return { content, title };
  } catch (err: any) {
    return null;
  }
}
