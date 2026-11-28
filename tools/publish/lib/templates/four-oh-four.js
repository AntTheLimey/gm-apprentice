const { escapeHtml, campaignImageSrc, isWebImageAddress } = require('../processor');
const { colorModeHeadHtml, htmlThemeAttr, previewsAttr, extraStylesheetTags, pageTypeAttr, footerHtml } = require('./base');

// The 404 page loads the previews script like every page, from the site root; nothing when off.
function previewsScriptTag(href) {
  return previewsAttr() ? `\n<script src="${href('js/previews.js')}"></script>\n` : '';
}

// The path a site is served under, from its address ('/' at the top of its host, '/campaign/' on a project site).
function sitePathOf(siteUrl) {
  if (siteUrl) {
    try { return new URL(siteUrl).pathname.replace(/\/$/, '') + '/'; } catch (_) { /* not an address */ }
  }
  return '/';
}

function fourOhFourTemplate(config) {
  const message = escapeHtml(config.four_oh_four.message);
  const siteTitle = escapeHtml(config.siteTitle);
  const campaignImage = config.theme && config.theme.campaign_image;
  const basePath = sitePathOf(config.siteUrl);
  const href = p => `${basePath}${p}`;

  // Match the rest of the site: load the genre theme overlay when one is configured,
  // otherwise the 404 falls back to the default (e.g. blue) accents. It goes BEFORE
  // theme.css, as in base.js, so the vault's own palette wins over the preset's (#268).
  const genreLinkTag = config.genrePreset
    ? `\n  <link rel="stylesheet" href="${href(`css/themes/${config.genrePreset}.css`)}">`
    : '';

  // Same cascade position as every other page: after the generated theme, before the
  // page-local <style>. Only linked when the build copied one.
  const overridesLinkTag = config.overridesCss
    ? `\n  <link rel="stylesheet" href="${href('css/overrides.css')}">`
    : '';

  const imageHtml = campaignImage
    ? `<img src="${isWebImageAddress(campaignImage) ? '' : basePath}${escapeHtml(campaignImageSrc(campaignImage))}" alt="${siteTitle}" class="four-oh-four-image">`
    : '';

  return `<!DOCTYPE html>
<html lang="en"${htmlThemeAttr()}>
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">${colorModeHeadHtml()}
  <title>Not Found — ${siteTitle}</title>
  <link rel="stylesheet" href="${href('css/style.css')}">${genreLinkTag}
  <link rel="stylesheet" href="${href('css/theme.css')}">${extraStylesheetTags(href)}${overridesLinkTag}
  <style>
    .four-oh-four-hero {
      text-align: center;
      padding: 4rem 1rem;
      min-height: 60vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
    }
    .four-oh-four-message {
      font-size: 1.5rem;
      font-style: italic;
      max-width: 36rem;
      margin: 2rem auto;
      line-height: 1.6;
      color: var(--theme-accent, var(--accent));
    }
    .four-oh-four-home {
      margin-top: 2rem;
      display: inline-block;
      padding: 0.75rem 1.5rem;
      background: var(--theme-accent, var(--accent));
      color: var(--white, #fff);
      border-radius: 0.375rem;
      font-weight: 600;
      text-decoration: none;
    }
    .four-oh-four-home:hover {
      opacity: 0.85;
      text-decoration: none;
    }
    .four-oh-four-image {
      max-width: 24rem;
      width: 100%;
      height: auto;
      border-radius: 0.5rem;
      margin-bottom: 1rem;
    }
  </style>
</head>
<body>

<header class="site-header">
  <h1><a href="${href('index.html')}">${siteTitle}</a></h1>
</header>

<main class="content"${pageTypeAttr('not-found')}${previewsAttr()}>
  <div class="four-oh-four-hero">
    ${imageHtml}
    <p class="four-oh-four-message">${message}</p>
    <a href="${href('index.html')}" class="four-oh-four-home">Return to Safety</a>
  </div>
</main>
${footerHtml('')}${previewsScriptTag(href)}
</body>
</html>`;
}

module.exports = { fourOhFourTemplate, sitePathOf };
