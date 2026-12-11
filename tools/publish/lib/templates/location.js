const { refTarget } = require('../wikilink');
const { escapeHtml, relativeHref, publishedSource, encodeHref, plainRefValue, referenceOf } = require('../processor');
const { baseShell, bodyHook, cssPath, rootPath, canonStatusBadge, portraitImg, clientScripts, headerValueText, connectionsSection, badgeSpan } = require('./base');
const { generateBreadcrumbs, renderBreadcrumbs } = require('../breadcrumbs');
const { getInitials } = require('./landing-data');
const { excerptFromMarkdown } = require('../excerpt');
const { canonicalNfc } = require('../unicode');

// The ref is author-typed, the title comes from a filename: canonicalize both to NFC (#139)
// or "Places Within", "Known Figures" and "What Happened Here" all vanish from an accented
// location page. Bare `===`, so no lookup-table wrapper can cover this.
function matchesRef(refValue, title) {
  if (!refValue) return false;
  const cleaned = canonicalNfc(refTarget(refValue).replace(/_/g, ' ').trim());
  const normalTitle = canonicalNfc(String(title || '').replace(/_/g, ' ').trim());
  return cleaned === normalTitle;
}

function locationTemplate(page, processedContent, navFor, config, imageMap, context) {
  const { pages, linkMap, publishConfig } = context || {};
  const fm = page.frontmatter;

  // Parse `[[Target|Alias]]` once: target keeps underscores for the linkMap lookup, label
  // is the alias or the humanized target. Reused by the breadcrumb.
  const parent = referenceOf(fm.parent_location);
  const parentTarget = parent && parent.target && linkMap ? linkMap[parent.target] : null;
  // A parent that is the campaign Overview (1.14.0 roots top-level places there) shows as the campaign's name.
  const overviewNames = (publishConfig && publishConfig._overviewNames) || new Set();
  // The campaign's name comes from the Overview's published page, its fields as the site shows them: a hidden
  // `campaign:` (or an Overview the site does not publish) leaves the link's own words.
  const parentPage = parentTarget ? (pages || []).find((p) => p.outputPath === parentTarget) : null;
  const parentFm = (parentPage && parentPage.frontmatter) || {};
  const campaignName = String(parentFm.type || '').trim().toLowerCase() === 'campaign_overview'
    && typeof parentFm.campaign === 'string' && parentFm.campaign.trim() ? parentFm.campaign.trim() : null;
  const parentIsOverview = Boolean(parent && parent.target && campaignName
    && overviewNames.has(canonicalNfc(String(parent.target).split('/').pop().replace(/_/g, ' ').trim()).toLowerCase()));
  const crumbs = generateBreadcrumbs(page.outputPath, parent ? {
    page,
    parentLocation: parentIsOverview ? campaignName : plainRefValue(fm.parent_location),
    // Breadcrumb hrefs are relative to the current page; linkMap holds the root-relative
    // output path, so make it relative or it resolves under the current dir and 404s.
    parentLocationHref: parentTarget ? encodeHref(relativeHref(page.outputPath, parentTarget)) : null,
  } : { page });
  const breadcrumbsHtml = renderBreadcrumbs(crumbs);

  // --- Zone 1: Hero Banner ---
  const hasPortrait = fm.portrait && imageMap && imageMap[String(fm.portrait).split('/').pop()];
  const badges = [];
  if (fm.location_type) badges.push(['location_type', headerValueText('location_type', fm.location_type)]);
  if (fm.atmosphere) badges.push(['atmosphere', headerValueText('atmosphere', fm.atmosphere)]);
  const badgeHtml = badges.map(([f, b]) => badgeSpan(f, b)).join('');

  let heroBanner;
  if (hasPortrait) {
    const imgSrc = portraitImg(fm, page.outputPath, imageMap || {});
    const imgMatch = (imgSrc || '').match(/src="([^"]+)"/);
    const imgUrl = imgMatch ? imgMatch[1] : '';
    heroBanner = `<div class="hero-banner">
  <img class="hero-banner-img" src="${imgUrl}" alt="${escapeHtml(page.displayTitle)}">
  <div class="hero-banner-overlay">
    <h1>${escapeHtml(page.displayTitle)}${canonStatusBadge(fm)}</h1>
    <div class="meta">${badgeHtml}</div>
  </div>
</div>`;
  } else {
    heroBanner = `<div class="hero-banner hero-banner-no-img">
  <h1>${escapeHtml(page.displayTitle)}${canonStatusBadge(fm)}</h1>
  <div class="meta">${badgeHtml}</div>
</div>`;
  }

  // --- Zone 2: Atmosphere pull-quote ---
  const quoteText = excerptFromMarkdown(publishedSource(page));
  const pullQuote = quoteText ? `<div class="pull-quote">${escapeHtml(quoteText)}</div>` : '';

  // --- Zone 3: Body content ---
  const bodyContent = processedContent.html || '';

  // --- Zone 4: Sub-location cards ("Places Within") ---
  const childLocations = (pages || []).filter(p =>
    p.frontmatter.type === 'location' && matchesRef(p.frontmatter.parent_location, page.title)
  );
  let subLocationsHtml = '';
  if (childLocations.length > 0) {
    const cards = childLocations.map(child => {
      const href = encodeHref(relativeHref(page.outputPath, child.outputPath));
      const excerpt = excerptFromMarkdown(publishedSource(child),
        { excludeSections: (publishConfig && publishConfig.exclude_sections) || [] });
      return `<a class="entity-card" href="${href}">
  <h4>${escapeHtml(child.displayTitle)}</h4>
  ${excerpt ? `<div class="card-excerpt">${escapeHtml(excerpt)}</div>` : ''}
</a>`;
    }).join('\n');
    subLocationsHtml = `<div class="sub-locations">
  <h2>Places Within</h2>
  <div class="card-grid">${cards}</div>
</div>`;
  }

  // --- Zone 5: Who's Here ("Known Figures") ---
  const locNPCs = (pages || []).filter(p =>
    (p.frontmatter.type === 'npc' || p.frontmatter.type === 'creature') &&
    matchesRef(p.frontmatter.location, page.title)
  );
  let whosHereHtml = '';
  if (locNPCs.length > 0) {
    const npcCards = locNPCs.map(npc => {
      const href = encodeHref(relativeHref(page.outputPath, npc.outputPath));
      const initials = getInitials(npc.displayTitle);
      const role = npc.frontmatter.occupation || '';
      return `<a class="npc-card" href="${href}">
  <div class="npc-icon">${escapeHtml(initials)}</div>
  <div><h4>${escapeHtml(npc.displayTitle)}</h4>${role ? `<div class="npc-role">${escapeHtml(role)}</div>` : ''}</div>
</a>`;
    }).join('\n');
    whosHereHtml = `<div class="whos-here">
  <h2>Known Figures</h2>
  <div class="npc-grid">${npcCards}</div>
</div>`;
  }

  // --- Zone 6: Location event timeline ("What Happened Here") ---
  const locEvents = (pages || []).filter(p =>
    p.frontmatter.type === 'event' && matchesRef(p.frontmatter.location, page.title)
  ).sort((a, b) => {
    const da = new Date(a.frontmatter.in_game_date || a.frontmatter.date || 0).getTime();
    const db = new Date(b.frontmatter.in_game_date || b.frontmatter.date || 0).getTime();
    return (isNaN(da) ? 0 : da) - (isNaN(db) ? 0 : db);
  });
  let timelineHtml = '';
  if (locEvents.length > 0) {
    const nodes = locEvents.map(ev => {
      const href = encodeHref(relativeHref(page.outputPath, ev.outputPath));
      const date = ev.frontmatter.in_game_date || ev.frontmatter.date || '';
      const outcome = ev.frontmatter.outcome || '';
      return `<div class="timeline-node">
  <span class="timeline-date">${escapeHtml(date)}</span>
  <a href="${href}">${escapeHtml(ev.displayTitle)}</a>
  ${outcome ? `<div class="timeline-summary">${escapeHtml(outcome)}</div>` : ''}
</div>`;
    }).join('\n');
    timelineHtml = `<div class="whos-here">
  <h2>What Happened Here</h2>
  <div class="entity-timeline">${nodes}</div>
</div>`;
  }

  const graphHtml = connectionsSection(page, publishConfig);

  const mainContent = [heroBanner, pullQuote, bodyHook(bodyContent), subLocationsHtml, whosHereHtml, timelineHtml, graphHtml]
    .filter(Boolean).join('\n');

  return baseShell({
    pageType: page.frontmatter.type,
    banner: processedContent.bannerHtml,
    title: page.displayTitle,
    siteTitle: config.siteTitle,
    cssHref: cssPath(page.outputPath),
    navHtml: navFor(page.outputPath, config),
    rootHref: rootPath(page.outputPath),
    content: mainContent,
    footer: config.footer,
    genrePreset: (publishConfig || {})._genrePreset,
    overridesCss: (publishConfig || {})._overridesCss,
    breadcrumbsHtml,
    scripts: clientScripts(page.outputPath),
  });
}

module.exports = { locationTemplate };
