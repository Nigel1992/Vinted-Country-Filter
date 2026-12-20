// ==UserScript==
// @name         Vinted Country & City Filter (client-side)
// @namespace    https://greasyfork.org/en/users/1550823-nigel1992
// @version      1.5.0
// @description  Adds a country and city indicator to Vinted items and allows client-side visual filtering by including/excluding selected countries. The script reads seller country and city from Vinted seller profile pages. It does not perform purchases, send messages, or modify anything on Vinted servers.
// @author       Nigel1992
// @license      MIT
// @match        https://www.vinted.nl/*
// @match        https://www.vinted.be/*
// @match        https://www.vinted.fr/*
// @match        https://www.vinted.it/*
// @match        https://www.vinted.es/*
// @match        https://www.vinted.de/*
// @match        https://www.vinted.se/*
// @match        https://www.vinted.lt/*
// @match        https://www.vinted.pl/*
// @match        https://www.vinted.cz/*
// @match        https://www.vinted.hu/*
// @match        https://www.vinted.sk/*
// @match        https://www.vinted.pt/*
// @match        https://www.vinted.lu/*
// @match        https://www.vinted.ro/*
// @match        https://www.vinted.gr/*
// @match        https://www.vinted.bg/*
// @match        https://www.vinted.si/*
// @match        https://www.vinted.hr/*
// @match        https://www.vinted.ie/*
// @match        https://www.vinted.com/*
// @match        https://www.vinted.at/*    // Austria 🇦🇹
// @match        https://www.vinted.dk/*    // Denmark 🇩🇰 (placeholder)
// @match        https://www.vinted.fi/*    // Finland 🇫🇮 (placeholder)
// @match        https://www.vinted.co.uk/* // United Kingdom 🇬🇧 (placeholder)
// @grant        none
// @run-at       document-end
// ==/UserScript==


(function () {
    // Check if user is logged in to Vinted

    function isUserLoggedIn() {
        // Vinted's CSS-module hash changes, but the class name consistently includes "header-avatar".
        return !!document.querySelector('figure[class*="header-avatar"]');
    }

    // Skip login check if captcha is being shown (isPausedForCaptcha or captcha warning visible)
    const captchaWarning = document.getElementById('vinted-captcha-warning');
    // Do not show login warning when visiting API or bundle pages directly (e.g., /api/... or /bundles/...)
    if (!isUserLoggedIn() && !(window.isPausedForCaptcha || (captchaWarning && captchaWarning.style.display === 'block')) && !window.location.pathname.includes('/api/') && !window.location.pathname.includes('/bundles/')) {
        const msg = '⚠️ [Vinted Country & City Filter] You must be logged in to Vinted for this script to work. Please log in and refresh the page.';
        const banner = document.createElement('div');
        banner.textContent = msg;
        banner.style.position = 'fixed';
        banner.style.top = '0';
        banner.style.left = '0';
        banner.style.width = '100vw';
        banner.style.background = '#ffefc1';
        banner.style.color = '#a00';
        banner.style.fontSize = '18px';
        banner.style.textAlign = 'center';
        banner.style.zIndex = '2147483647';
        banner.style.padding = '16px 0';
        banner.style.boxShadow = '0 2px 8px rgba(0,0,0,0.08)';
        banner.style.fontFamily = 'inherit';
        banner.style.fontWeight = 'bold';
        banner.style.letterSpacing = '0.5px';
        banner.style.userSelect = 'none';
        // Add margin to body so banner doesn't cover top nav
        document.body.style.marginTop = '56px';
        document.body.appendChild(banner);
        return;
    }

    'use strict';

    /* =========================
       Page Filter - Only run on homepage and catalog pages
    ========================== */

    function isAllowedPage() {
        const path = location.pathname;
        // Allow: homepage ("/"), catalog pages ("/catalog/..."), and search results
        return path === '/' ||
               path.startsWith('/catalog') ||
               path.startsWith('/vetements') ||  // French catalog
               path.startsWith('/kleding') ||    // Dutch catalog
               path.startsWith('/ropa') ||       // Spanish catalog
               path.startsWith('/abbigliamento') || // Italian catalog
               path.startsWith('/kleidung') ||   // German catalog
               path.startsWith('/kläder');       // Swedish catalog
    }

    // Exit early if not on an allowed page
    if (!isAllowedPage()) {
        return;
    }

    /*
    USER INFORMATION (Greasy Fork transparency):

    - This script retrieves country and city information from the seller's
      Vinted profile page (/member/{sellerId}).
    - Filtering is purely visual (opacity and grayscale) and does not affect
      Vinted search results or server-side filters.
    - The script may temporarily pause if Vinted returns a 403 (captcha)
      or 429 (rate limit). In this case the user must manually solve the captcha.
    - No data is sent to third parties. The script contains no tracking,
      advertising, miners, or other self-gain functionality.
    */

    /* =========================
       Settings & state
    ========================== */

    let includedCountries = JSON.parse(sessionStorage.getItem('vinted_included_countries') || '[]');
    // Normalize any previously saved entries
    includedCountries = includedCountries.map(c => normalizeCountryName(c));
    let isFilterEnabled = sessionStorage.getItem('vinted_filter_enabled') !== 'false'; // Default: enabled
    let isProcessing = false;
    let activeFetches = 0;
    const MAX_CONCURRENT_FETCHES = 6;
    let isPausedForCaptcha = false;
    let rateLimitUntil = 0;
    let captchaPopup = null;
    let captchaCheckInterval = null;
    let isWaitingForEnglish = false;
    let englishCheckComplete = false;
    let darkMode = sessionStorage.getItem('vinted_dark_mode') === 'true';
    let countrySectionCollapsed = sessionStorage.getItem('vinted_country_collapsed') === 'true';
    let isPaused = false;
    let flaggedSellers = new Set(JSON.parse(localStorage.getItem('vinted_flagged_sellers') || '[]'));
    let hasShownCaptchaAlert = false;
    let activeTab = sessionStorage.getItem('vinted_active_tab') || 'main';

    const processedItems = new Map();
    const queue = [];
    const CACHE_PREFIX = 'vinted_item_v7_profile_';
    const SELLER_CACHE_PREFIX = 'vinted_seller_v1_profile_';
    const sellerLocations = new Map();
    const sellerFetchesInFlight = new Set();
    let itemSellerMap = new Map();
    let sellerMapStamp = '';
    const PRESETS_PREFIX = 'vinted_preset_';

    // Remove stale cache entries from older versions (they may contain wrong locations).
    // Reuse seller locations that came from profile pages.
    try {
        Object.keys(localStorage).forEach((key) => {
            if (key.startsWith('vinted_item_') && !key.startsWith(CACHE_PREFIX)) {
                localStorage.removeItem(key);
            } else if (key.startsWith('vinted_seller_')) {
                if (!key.startsWith(SELLER_CACHE_PREFIX)) {
                    localStorage.removeItem(key);
                } else {
                    const data = JSON.parse(localStorage.getItem(key));
                    if (data && data.source === 'profile' && data.sellerId && (data.displayCountry || data.country)) {
                        sellerLocations.set(data.sellerId, data);
                    }
                }
            }
        });
    } catch (e) {
        // ignore
    }

    const countryToFlag = {
        'netherlands': '🇳🇱',
        'belgium': '🇧🇪',
        'france': '🇫🇷',
        'germany': '🇩🇪',
        'spain': '🇪🇸',
        'italy': '🇮🇹',
        'portugal': '🇵🇹',
        'poland': '🇵🇱',
        'united kingdom': '🇬🇧',
        'uk': '🇬🇧',
        'sweden': '🇸🇪',
        'denmark': '🇩🇰',
        'finland': '🇫🇮',
        'ireland': '🇮🇪',
        'austria': '🇦🇹',
        'romania': '🇷🇴',
        'greece': '🇬🇷',
        'bulgaria': '🇧🇬',
        'slovenia': '🇸🇮',
        'croatia': '🇭🇷',
        'czech republic': '🇨🇿',
        'hungary': '🇭🇺',
        'slovakia': '🇸🇰',
        'lithuania': '🇱🇹',
        'luxembourg': '🇱🇺'
    };

    // Normalize country names (API/profile/page) to canonical keys used throughout the script
    function normalizeCountryName(name) {
        if (!name) return '';
        const s = String(name).toLowerCase().trim().replace(/\s+/g, ' ');

        if (s === 'uk' || s === 'gb' || s.includes('united kingdom') || s.includes('great britain') || s.includes('royaume-uni') || s.includes('verenigd koninkrijk') || s.includes('vereinigtes königreich') || s.includes('regno unito') || s.includes('reino unido')) return 'united kingdom';
        if (s.includes('czech') || s.includes('tchéqu') || s.includes('tsjechi') || s.includes('tschech') || s.includes('chequia')) return 'czech republic';
        if (s.includes('slovak') || s.includes('slovaqu') || s.includes('slowak') || s.includes('eslovaqu')) return 'slovakia';
        if (s.includes('luxembourg') || s.includes('luxemburg') || s.includes('lussemburgo')) return 'luxembourg';
        if (s.includes('ireland') || s.includes('irlande') || s.includes('ierland') || s.includes('irlanda')) return 'ireland';
        if (s.includes('nether') || s.includes('nieder') || s.includes('pays-bas') || s.includes('paesi bassi') || s.includes('holanda') || s.includes('nederland')) return 'netherlands';
        if (s.includes('belg') || s.includes('belgi')) return 'belgium';
        if (s.includes('france') || s.includes('frankrijk') || s.includes('frankreich') || s.includes('francia')) return 'france';
        if (s.includes('german') || s.includes('deutsch') || s.includes('allemagne') || s.includes('duitsland') || s.includes('alemania') || s.includes('germania')) return 'germany';
        if (s.includes('spain') || s.includes('espa') || s.includes('spanje') || s.includes('spanien') || s.includes('espagne') || s.includes('spagna')) return 'spain';
        if (s.includes('italy') || s.includes('ital') || s.includes('italie') || s.includes('italien')) return 'italy';
        if (s.includes('portug')) return 'portugal';
        if (s.includes('poland') || s.includes('polen') || s.includes('pologne') || s.includes('polonia') || s.includes('polska')) return 'poland';
        if (s.includes('sweden') || s.includes('schweden') || s.includes('suède') || s.includes('zweden') || s.includes('svezia') || s.includes('suecia')) return 'sweden';
        if (s.includes('denmark') || s.includes('dänemark') || s.includes('danemark') || s.includes('denemarken') || s.includes('dinamarca') || s.includes('danimarca') || s.includes('danmark')) return 'denmark';
        if (s.includes('finland') || s.includes('finnland') || s.includes('finlande') || s.includes('finlandia')) return 'finland';
        if (s.includes('austria') || s.includes('österreich') || s.includes('autriche') || s.includes('oostenrijk') || s.includes('austrija')) return 'austria';
        if (s.includes('romania') || s.includes('roumanie') || s.includes('roemeni') || s.includes('rumän')) return 'romania';
        if (s.includes('greece') || s.includes('grèce') || s.includes('griekenland') || s.includes('grecia') || s.includes('griechen')) return 'greece';
        if (s.includes('bulgar')) return 'bulgaria';
        if (s.includes('sloven')) return 'slovenia';
        if (s.includes('croat') || s.includes('kroat') || s.includes('hrvatsk')) return 'croatia';
        if (s.includes('lithuan') || s.includes('litouwen') || s.includes('litauen') || s.includes('lituanie') || s.includes('lituania')) return 'lithuania';
        if (s.includes('hungary') || s.includes('hongar') || s.includes('ungarn') || s.includes('ungaria') || s.includes('magyar')) return 'hungary';

        const keywords = ['netherlands','belgium','france','germany','spain','italy','portugal','poland','sweden','denmark','finland','austria','romania','greece','bulgaria','slovenia','croatia','lithuania','hungary'];
        for (const kw of keywords) {
            if (s.includes(kw)) return kw;
        }
        return s;
    }

    /* =========================
       Auto Captcha Solver
    ========================== */

    function getCaptchaProbeUrl() {
        // Use a normal page (not the removed /api/v2/items/.../details endpoint)
        return `https://${location.hostname}/member/1`;
    }

    function openCaptchaPopup(targetUrl) {
        const popupUrl = targetUrl || getCaptchaProbeUrl();
        
        // Close existing popup if any
        if (captchaPopup && !captchaPopup.closed) {
            captchaPopup.close();
        }
        
        // Open small popup window
        captchaPopup = window.open(
            popupUrl,
            'VintedCaptcha',
            'width=500,height=600,scrollbars=yes,resizable=yes'
        );
        
        // Check if popup was blocked
        if (!captchaPopup || captchaPopup.closed || typeof captchaPopup.closed === 'undefined') {
            console.warn('[Vinted Filter] Popup was blocked by browser. Please allow popups for this site and refresh the page.');
            updateStatusMessage('⚠️ Popup blocked! Please allow popups for this site in your browser settings, then refresh the page and try again.');
            alert('Vinted Filter: Popup was blocked! Please allow popups for this site in your browser settings, then refresh the page and try again.');
            return false;
        } else {
            updateStatusMessage('A popup window has been opened to automatically solve the captcha. Please complete the captcha in the popup window. The script will automatically detect when it\'s solved and continue processing. If you do not see a popup, check your browser\'s popup settings.');
        }
        // Start checking if captcha is solved
        startCaptchaCheck();
        return true;
    }

    function startCaptchaCheck() {
        // Clear any existing interval
        if (captchaCheckInterval) {
            clearInterval(captchaCheckInterval);
        }
        
        captchaCheckInterval = setInterval(async () => {
            try {
                // Probe a normal page to see if captcha/challenge is cleared
                const response = await fetch(getCaptchaProbeUrl(), {
                    credentials: 'include',
                    cache: 'no-store'
                });

                if (response.status === 403 || response.status === 429) return;

                if (response.ok) {
                    const text = await response.text();
                    // If we get normal HTML (not a challenge page), consider captcha solved
                    const looksLikeChallenge =
                        text.includes('_fs-ch-') ||
                        text.includes('Content-Security-Policy') && text.includes('sha256-') && text.length < 10000 ||
                        /captcha|challenge/i.test(text) && text.length < 10000;

                    if (!looksLikeChallenge) {
                        console.log('[Vinted Filter] Captcha appears solved (page fetch succeeded)');
                        onCaptchaSolved();
                        return;
                    }
                }
            } catch (e) {
                console.log('[Vinted Filter] Captcha check error:', e);
                // Ignore errors, keep checking
            }
        }, 1500); // Check every 1.5 seconds
    }

    function onCaptchaSolved() {
        // Stop checking
        if (captchaCheckInterval) {
            clearInterval(captchaCheckInterval);
            captchaCheckInterval = null;
        }

        hasShownCaptchaAlert = false;
        
        // Close popup - try multiple times to ensure it closes
        if (captchaPopup && !captchaPopup.closed) {
            console.log('[Vinted Filter] Attempting to close captcha popup...');
            try {
                captchaPopup.close();
            } catch (e) {
                console.warn('[Vinted Filter] Error closing popup:', e);
            }
            
            // Retry closing after a short delay in case it didn't work immediately
            setTimeout(() => {
                if (captchaPopup && !captchaPopup.closed) {
                    console.log('[Vinted Filter] Retrying popup close...');
                    try {
                        captchaPopup.close();
                    } catch (e) {
                        console.warn('[Vinted Filter] Error on retry:', e);
                    }
                }
                captchaPopup = null;
            }, 500);
        } else {
            captchaPopup = null;
        }
        
        // Resume processing
        isPausedForCaptcha = false;
        const warningEl = document.getElementById('vinted-captcha-warning');
        if (warningEl) {
            warningEl.style.display = 'none';
        }
        
        updateStatusMessage('✅ Captcha solved! Resuming...');
        
        // Small delay before resuming
        setTimeout(() => {
            updateStatusMessage('Processing items...');
        }, 1500);
    }

    /* =========================
       UI Menu - Enhanced GUI
    ========================== */

    function createMenu() {
        // Don't show menu on API pages
        if (location.pathname.startsWith('/api')) return;

        if (document.getElementById('vinted-filter-menu')) return;

        const menu = document.createElement('div');
        menu.id = 'vinted-filter-menu';
        const maxHeight = Math.max(window.innerHeight * 0.5, 300); // 50% of screen height, min 300px
        menu.style.cssText = `
            position: fixed;
            top: 80px;
            right: 20px;
            z-index: 9999999;
            background: linear-gradient(135deg, ${darkMode ? '#1e1e1e 0%, #2d2d2d 100%' : '#ffffff 0%, #f8f9fa 100%'});
            border: 2px solid #007782;
            padding: 20px;
            border-radius: 16px;
            box-shadow: 0 12px 40px rgba(0,119,130,0.3);
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, Cantarell, sans-serif;
            min-width: 280px;
            max-width: 320px;
            max-height: ${maxHeight}px;
            overflow-y: auto;
            transition: all 0.3s ease;
            color: ${darkMode ? '#fff' : '#333'};
        `;

        const hiddenCount = Array.from(processedItems.values()).filter(item => item.country && !includedCountries.includes(item.country) && includedCountries.length > 0).length;

        menu.innerHTML = `
            <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; padding-bottom: 12px; border-bottom: 2px solid ${darkMode ? '#444' : '#e0e0e0'};">
                <div style="display: flex; align-items: center; gap: 8px;">
                    <span style="font-size: 24px;">🌍</span>
                    <strong style="color: #007782; font-size: 18px; font-weight: 600;">Location Filter</strong>
                </div>
                <div style="display: flex; gap: 4px;">
                    <button id="vinted-dark-toggle" style="background: none; border: none; font-size: 18px; cursor: pointer; color: #666; padding: 4px 8px; border-radius: 4px; transition: background 0.2s;" title="Toggle dark mode">${darkMode ? '☀️' : '🌙'}</button>
                    <button id="vinted-pause-toggle" style="background: none; border: none; font-size: 18px; cursor: pointer; color: #666; padding: 4px 8px; border-radius: 4px; transition: background 0.2s;" title="${isPaused ? 'Resume processing' : 'Pause processing'}">${isPaused ? '▶' : '⏸'}</button>
                    <button id="vinted-toggle-menu" style="background: none; border: none; font-size: 20px; cursor: pointer; color: #666; padding: 4px 8px; border-radius: 4px; transition: background 0.2s;" title="Minimize (Alt+V)">−${hiddenCount > 0 ? ` (${hiddenCount})` : ''}</button>
                </div>
            </div>

            <div id="vinted-tab-bar" style="display: flex; gap: 8px; margin-bottom: 12px;">
                <button class="vinted-tab-btn" data-tab="main">Main</button>
                <button class="vinted-tab-btn" data-tab="settings">Settings</button>
            </div>

            <div id="vinted-menu-content">
                <div id="vinted-tab-main" class="vinted-tab-panel" style="display: ${activeTab === 'main' ? 'block' : 'none'};">
                    <div style="
                        display: flex;
                        align-items: center;
                        justify-content: space-between;
                        padding: 12px;
                        background: ${darkMode ? '#333' : '#f0f9f9'};
                        border-radius: 10px;
                        margin-bottom: 12px;
                        border: 2px solid #007782;
                    ">
                        <span style="color: ${darkMode ? '#ddd' : '#333'}; font-weight: 500; font-size: 14px;">Filter Active</span>
                        <label style="
                            position: relative;
                            display: inline-block;
                            width: 50px;
                            height: 26px;
                            cursor: pointer;
                        ">
                            <input type="checkbox" id="vinted-filter-toggle" ${isFilterEnabled ? 'checked' : ''} style="
                                opacity: 0;
                                width: 0;
                                height: 0;
                            ">
                            <span id="vinted-toggle-slider" style="
                                position: absolute;
                                cursor: pointer;
                                top: 0;
                                left: 0;
                                right: 0;
                                bottom: 0;
                                background-color: ${isFilterEnabled ? '#007782' : '#ccc'};
                                transition: 0.3s;
                                border-radius: 26px;
                            ">
                                <span style="
                                    position: absolute;
                                    content: '';
                                    height: 20px;
                                    width: 20px;
                                    left: ${isFilterEnabled ? '27px' : '3px'};
                                    bottom: 3px;
                                    background-color: white;
                                    transition: 0.3s;
                                    border-radius: 50%;
                                    box-shadow: 0 2px 4px rgba(0,0,0,0.2);
                                "></span>
                            </span>
                        </label>
                    </div>

                    <div style="background: ${darkMode ? '#333' : '#f5f5f5'}; border-radius: 10px; padding: 12px; margin-bottom: 12px;">
                        <div id="vinted-match-count" style="
                            display: flex;
                            align-items: center;
                            justify-content: space-between;
                            margin-bottom: 8px;
                        " title="Items not excluded by your country filter (shown at full opacity)">
                            <span style="color: ${darkMode ? '#aaa' : '#666'}; font-size: 13px; font-weight: 500;">✅ Shown Items:</span>
                            <span id="vinted-match-number" style="
                                background: #4caf50;
                                color: white;
                                padding: 4px 12px;
                                border-radius: 12px;
                                font-weight: 600;
                                font-size: 14px;
                                min-width: 40px;
                                text-align: center;
                            ">0</span>
                        </div>
                        <div id="vinted-total-count" style="
                            display: flex;
                            align-items: center;
                            justify-content: space-between;
                            margin-bottom: 8px;
                        " title="Total number of items on the current page that have been scanned for location data">
                            <span style="color: ${darkMode ? '#aaa' : '#666'}; font-size: 13px; font-weight: 500;">📦 Total on Page:</span>
                            <span id="vinted-total-number" style="
                                background: #2196f3;
                                color: white;
                                padding: 4px 12px;
                                border-radius: 12px;
                                font-weight: 600;
                                font-size: 14px;
                                min-width: 40px;
                                text-align: center;
                            ">0</span>
                        </div>
                        <div id="vinted-queue-count" style="
                            display: flex;
                            align-items: center;
                            justify-content: space-between;
                        " title="Items currently waiting to be scanned for location data via the API">
                            <span style="color: ${darkMode ? '#aaa' : '#666'}; font-size: 13px; font-weight: 500;">⏳ In Queue:</span>
                            <span id="vinted-queue-number" style="
                                background: #ff9800;
                                color: white;
                                padding: 4px 12px;
                                border-radius: 12px;
                                font-weight: 600;
                                font-size: 14px;
                                min-width: 40px;
                                text-align: center;
                            ">0</span>
                        </div>
                        <div id="vinted-rate-limit-status" style="
                            display: none;
                            margin-top: 8px;
                            padding: 6px 8px;
                            background: ${darkMode ? '#4e342e' : '#fff3e0'};
                            color: ${darkMode ? '#ffcc80' : '#e65100'};
                            border-radius: 6px;
                            font-size: 11px;
                            font-weight: 600;
                            text-align: center;
                        "></div>
                    </div>

                    <div id="vinted-progress-bar-container" style="
                        background: #e0e0e0;
                        border-radius: 10px;
                        height: 8px;
                        margin-bottom: 12px;
                        overflow: hidden;
                        display: none;
                    ">
                        <div id="vinted-progress-bar" style="
                            background: linear-gradient(90deg, #007782, #00a8b5);
                            height: 100%;
                            width: 0%;
                            transition: width 0.3s ease;
                            border-radius: 10px;
                        "></div>
                    </div>

                    <div id="vinted-language-warning" style="
                        display: none;
                        background: linear-gradient(135deg, #fff3cd 0%, #ffeaa7 100%);
                        border: 2px solid #ffc107;
                        padding: 14px;
                        border-radius: 10px;
                        font-size: 13px;
                        margin-bottom: 12px;
                    ">
                        <div style="
                            display: flex;
                            align-items: center;
                            gap: 8px;
                            margin-bottom: 10px;
                            font-weight: 600;
                            color: #856404;
                        ">
                            <span style="font-size: 20px;">⚠️</span>
                            <span>Language Warning</span>
                        </div>
                        <p style="margin: 0; color: #856404; line-height: 1.5;">
                            This script only works when Vinted is set to <strong>English</strong>. Please change your language to English in your Vinted settings to use this filter.
                        </p>
                    </div>

                    <div id="vinted-status-message" style="
                        font-size: 12px;
                        color: ${darkMode ? '#aaa' : '#666'};
                        text-align: center;
                        padding: 8px;
                        background: ${darkMode ? '#333' : '#f9f9f9'};
                        border-radius: 8px;
                        margin-bottom: 12px;
                        min-height: 20px;
                    ">Ready to filter items...</div>

                    <div id="vinted-captcha-warning" style="
                        display: none;
                        background: linear-gradient(135deg, #ffebee 0%, #ffcdd2 100%);
                        border: 2px solid #f44336;
                        padding: 14px;
                        border-radius: 10px;
                        font-size: 13px;
                        margin-top: 12px;
                    ">
                        <div style="
                            display: flex;
                            align-items: center;
                            gap: 8px;
                            margin-bottom: 10px;
                            font-weight: 600;
                            color: #c62828;
                        ">
                            <span style="font-size: 20px;">🔓</span>
                            <span>Auto-Solving Captcha</span>
                        </div>
                        <p style="margin: 0; color: #555; line-height: 1.5;">
                            A popup window has been opened to automatically solve the captcha. Please complete the captcha in the popup window. The script will automatically detect when it's solved and continue processing.
                        </p>
                    </div>

                    <div style="display: flex; gap: 8px; margin-top: 12px;">
                        <button id="vinted-reset-stats" style="
                            flex: 1;
                            padding: 10px;
                            background: #9c27b0;
                            color: white;
                            border: none;
                            border-radius: 8px;
                            font-weight: 500;
                            cursor: pointer;
                            font-size: 12px;
                            transition: background 0.2s;
                        " onmouseover="this.style.background='#7b1fa2'" onmouseout="this.style.background='#9c27b0'" title="Reset stats counters">📊 Reset Stats</button>
                        <button id="vinted-clear-cache" style="
                            flex: 1;
                            padding: 10px;
                            background: #757575;
                            color: white;
                            border: none;
                            border-radius: 8px;
                            font-weight: 500;
                            cursor: pointer;
                            font-size: 12px;
                            transition: background 0.2s;
                        " onmouseover="this.style.background='#616161'" onmouseout="this.style.background='#757575'" title="Clear cached item data">
                            🗑️ Clear Cache
                        </button>
                    </div>

                    <div style="display: flex; gap: 8px; margin-top: 8px;">
                        <a href="https://greasyfork.org/en/scripts/559753-vinted-country-city-filter-client-side/feedback" target="_blank" style="
                            flex: 1;
                            padding: 8px;
                            background: #007782;
                            color: white;
                            border: none;
                            border-radius: 8px;
                            font-weight: 500;
                            cursor: pointer;
                            font-size: 11px;
                            text-align: center;
                            text-decoration: none;
                            transition: background 0.2s;
                        " onmouseover="this.style.background='#005f6b'" onmouseout="this.style.background='#007782'">
                            💬 Feedback
                        </a>
                        <a href="https://greasyfork.org/en/scripts/559753-vinted-country-city-filter-client-side/feedback" target="_blank" style="
                            flex: 1;
                            padding: 8px;
                            background: #dc3545;
                            color: white;
                            border: none;
                            border-radius: 8px;
                            font-weight: 500;
                            cursor: pointer;
                            font-size: 11px;
                            text-align: center;
                            text-decoration: none;
                            transition: background 0.2s;
                        " onmouseover="this.style.background='#c82333'" onmouseout="this.style.background='#dc3545'">
                            🐛 Report Issue
                        </a>
                    </div>
                </div>

                <div id="vinted-tab-settings" class="vinted-tab-panel" style="display: ${activeTab === 'settings' ? 'block' : 'none'};">
                    <div id="vinted-presets-section" style="margin-bottom: 16px; padding: 12px; background: ${darkMode ? '#333' : '#f5f5f5'}; border-radius: 10px;">
                        <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px;">
                            <label style="color: ${darkMode ? '#ddd' : '#333'}; font-weight: 500; font-size: 14px;">Presets:</label>
                            <button id="vinted-quick-save-preset" style="
                                padding: 4px 8px;
                                background: #007782;
                                color: white;
                                border: none;
                                border-radius: 6px;
                                font-weight: 500;
                                cursor: pointer;
                                font-size: 11px;
                                transition: background 0.2s;
                            " onmouseover="this.style.background='#005f6b'" onmouseout="this.style.background='#007782'" title="Save current filter as preset">💾 Save</button>
                        </div>
                        <select id="vinted-preset-select" style="
                            width: 100%;
                            padding: 6px;
                            background: ${darkMode ? '#444' : 'white'};
                            color: ${darkMode ? '#fff' : '#000'};
                            border: 1px solid #007782;
                            border-radius: 6px;
                            cursor: pointer;
                            font-size: 12px;
                            margin-bottom: 6px;
                        ">
                            <option value="">-- Select preset --</option>
                        </select>
                        <div style="display: flex; gap: 6px;">
                            <button id="vinted-load-preset" style="
                                flex: 1;
                                padding: 6px;
                                background: #4caf50;
                                color: white;
                                border: none;
                                border-radius: 6px;
                                font-weight: 500;
                                cursor: pointer;
                                font-size: 11px;
                                transition: background 0.2s;
                            " onmouseover="this.style.background='#388e3c'" onmouseout="this.style.background='#4caf50'" title="Load selected preset">Load</button>
                            <button id="vinted-delete-preset" style="
                                flex: 1;
                                padding: 6px;
                                background: #f44336;
                                color: white;
                                border: none;
                                border-radius: 6px;
                                font-weight: 500;
                                cursor: pointer;
                                font-size: 11px;
                                transition: background 0.2s;
                            " onmouseover="this.style.background='#d32f2f'" onmouseout="this.style.background='#f44336'" title="Delete selected preset">Delete</button>
                        </div>
                        <div style="display: flex; gap: 6px; margin-top: 6px;">
                            <button id="vinted-export-presets" style="
                                flex: 1;
                                padding: 6px;
                                background: #2196f3;
                                color: white;
                                border: none;
                                border-radius: 6px;
                                font-weight: 500;
                                cursor: pointer;
                                font-size: 11px;
                                transition: background 0.2s;
                            " onmouseover="this.style.background='#1976d2'" onmouseout="this.style.background='#2196f3'" title="Export all presets as JSON">📥 Export</button>
                            <button id="vinted-import-presets" style="
                                flex: 1;
                                padding: 6px;
                                background: #ff9800;
                                color: white;
                                border: none;
                                border-radius: 6px;
                                font-weight: 500;
                                cursor: pointer;
                                font-size: 11px;
                                transition: background 0.2s;
                            " onmouseover="this.style.background='#f57c00'" onmouseout="this.style.background='#ff9800'" title="Import presets from JSON">📤 Import</button>
                        </div>
                    </div>

                    <div id="vinted-filter-options" style="${isFilterEnabled ? '' : 'opacity: 0.5; pointer-events: none;'}">
                        <div style="margin-bottom: 16px;">
                            <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px;">
                                <label style="display: block; color: ${darkMode ? '#ddd' : '#333'}; font-weight: 500; font-size: 14px;">
                                    Include Countries:
                                </label>
                                <button id="vinted-toggle-countries" style="
                                    background: #007782;
                                    color: white;
                                    border: none;
                                    border-radius: 4px;
                                    padding: 2px 8px;
                                    font-size: 11px;
                                    cursor: pointer;
                                    transition: background 0.2s;
                                " onmouseover="this.style.background='#005f6b'" onmouseout="this.style.background='#007782'" title="${countrySectionCollapsed ? 'Expand' : 'Collapse'}">${countrySectionCollapsed ? '▶' : '▼'}</button>
                            </div>
                            <div id="vinted-country-checkboxes" style="
                                display: ${countrySectionCollapsed ? 'none' : 'grid'};
                                grid-template-columns: 1fr 1fr;
                                gap: 8px;
                                max-height: 200px;
                                overflow-y: auto;
                            ">
                                <label style="display: flex; align-items: center; gap: 6px; padding: 6px; border-radius: 6px; cursor: pointer; transition: background 0.2s; color: ${darkMode ? '#ddd' : '#333'};" onmouseover="this.style.background='${darkMode ? '#444' : '#f0f0f0'}'" onmouseout="this.style.background='transparent'">
                                    <input type="checkbox" id="include-netherlands" style="margin: 0;">
                                    <span>🇳🇱 Netherlands</span>
                                </label>
                                <label style="display: flex; align-items: center; gap: 6px; padding: 6px; border-radius: 6px; cursor: pointer; transition: background 0.2s; color: ${darkMode ? '#ddd' : '#333'};" onmouseover="this.style.background='${darkMode ? '#444' : '#f0f0f0'}'" onmouseout="this.style.background='transparent'">
                                    <input type="checkbox" id="include-belgium" style="margin: 0;">
                                    <span>🇧🇪 Belgium</span>
                                </label>
                                <label style="display: flex; align-items: center; gap: 6px; padding: 6px; border-radius: 6px; cursor: pointer; transition: background 0.2s; color: ${darkMode ? '#ddd' : '#333'};" onmouseover="this.style.background='${darkMode ? '#444' : '#f0f0f0'}'" onmouseout="this.style.background='transparent'">
                                    <input type="checkbox" id="include-france" style="margin: 0;">
                                    <span>🇫🇷 France</span>
                                </label>
                                <label style="display: flex; align-items: center; gap: 6px; padding: 6px; border-radius: 6px; cursor: pointer; transition: background 0.2s; color: ${darkMode ? '#ddd' : '#333'};" onmouseover="this.style.background='${darkMode ? '#444' : '#f0f0f0'}'" onmouseout="this.style.background='transparent'">
                                    <input type="checkbox" id="include-germany" style="margin: 0;">
                                    <span>🇩🇪 Germany</span>
                                </label>
                                <label style="display: flex; align-items: center; gap: 6px; padding: 6px; border-radius: 6px; cursor: pointer; transition: background 0.2s; color: ${darkMode ? '#ddd' : '#333'};" onmouseover="this.style.background='${darkMode ? '#444' : '#f0f0f0'}'" onmouseout="this.style.background='transparent'">
                                    <input type="checkbox" id="include-spain" style="margin: 0;">
                                    <span>🇪🇸 Spain</span>
                                </label>
                                <label style="display: flex; align-items: center; gap: 6px; padding: 6px; border-radius: 6px; cursor: pointer; transition: background 0.2s; color: ${darkMode ? '#ddd' : '#333'};" onmouseover="this.style.background='${darkMode ? '#444' : '#f0f0f0'}'" onmouseout="this.style.background='transparent'">
                                    <input type="checkbox" id="include-italy" style="margin: 0;">
                                    <span>🇮🇹 Italy</span>
                                </label>
                                <label style="display: flex; align-items: center; gap: 6px; padding: 6px; border-radius: 6px; cursor: pointer; transition: background 0.2s; color: ${darkMode ? '#ddd' : '#333'};" onmouseover="this.style.background='${darkMode ? '#444' : '#f0f0f0'}'" onmouseout="this.style.background='transparent'">
                                    <input type="checkbox" id="include-portugal" style="margin: 0;">
                                    <span>🇵🇹 Portugal</span>
                                </label>
                                <label style="display: flex; align-items: center; gap: 6px; padding: 6px; border-radius: 6px; cursor: pointer; transition: background 0.2s; color: ${darkMode ? '#ddd' : '#333'};" onmouseover="this.style.background='${darkMode ? '#444' : '#f0f0f0'}'" onmouseout="this.style.background='transparent'">
                                    <input type="checkbox" id="include-poland" style="margin: 0;">
                                    <span>🇵🇱 Poland</span>
                                </label>
                                <label style="display: flex; align-items: center; gap: 6px; padding: 6px; border-radius: 6px; cursor: pointer; transition: background 0.2s; color: ${darkMode ? '#ddd' : '#333'};" onmouseover="this.style.background='${darkMode ? '#444' : '#f0f0f0'}'" onmouseout="this.style.background='transparent'">
                                    <input type="checkbox" id="include-sweden" style="margin: 0;">
                                    <span>🇸🇪 Sweden</span>
                                </label>
                                <label style="display: flex; align-items: center; gap: 6px; padding: 6px; border-radius: 6px; cursor: pointer; transition: background 0.2s; color: ${darkMode ? '#ddd' : '#333'};" onmouseover="this.style.background='${darkMode ? '#444' : '#f0f0f0'}'" onmouseout="this.style.background='transparent'">
                                    <input type="checkbox" id="include-denmark" style="margin: 0;">
                                    <span>🇩🇰 Denmark</span>
                                </label>
                                <label style="display: flex; align-items: center; gap: 6px; padding: 6px; border-radius: 6px; cursor: pointer; transition: background 0.2s; color: ${darkMode ? '#ddd' : '#333'};" onmouseover="this.style.background='${darkMode ? '#444' : '#f0f0f0'}'" onmouseout="this.style.background='transparent'">
                                    <input type="checkbox" id="include-finland" style="margin: 0;">
                                    <span>🇫🇮 Finland</span>
                                </label>
                                <label style="display: flex; align-items: center; gap: 6px; padding: 6px; border-radius: 6px; cursor: pointer; transition: background 0.2s; color: ${darkMode ? '#ddd' : '#333'};" onmouseover="this.style.background='${darkMode ? '#444' : '#f0f0f0'}'" onmouseout="this.style.background='transparent'">
                                    <input type="checkbox" id="include-united-kingdom" style="margin: 0;">
                                    <span>🇬🇧 United Kingdom</span>
                                </label>
                                <label style="display: flex; align-items: center; gap: 6px; padding: 6px; border-radius: 6px; cursor: pointer; transition: background 0.2s; color: ${darkMode ? '#ddd' : '#333'};" onmouseover="this.style.background='${darkMode ? '#444' : '#f0f0f0'}'" onmouseout="this.style.background='transparent'">
                                    <input type="checkbox" id="include-ireland" style="margin: 0;">
                                    <span>🇮🇪 Ireland</span>
                                </label>
                                <label style="display: flex; align-items: center; gap: 6px; padding: 6px; border-radius: 6px; cursor: pointer; transition: background 0.2s; color: ${darkMode ? '#ddd' : '#333'};" onmouseover="this.style.background='${darkMode ? '#444' : '#f0f0f0'}'" onmouseout="this.style.background='transparent'">
                                    <input type="checkbox" id="include-austria" style="margin: 0;">
                                    <span>🇦🇹 Austria</span>
                                </label>
                                <label style="display: flex; align-items: center; gap: 6px; padding: 6px; border-radius: 6px; cursor: pointer; transition: background 0.2s; color: ${darkMode ? '#ddd' : '#333'};" onmouseover="this.style.background='${darkMode ? '#444' : '#f0f0f0'}'" onmouseout="this.style.background='transparent'">
                                    <input type="checkbox" id="include-romania" style="margin: 0;">
                                    <span>🇷🇴 Romania</span>
                                </label>
                                <label style="display: flex; align-items: center; gap: 6px; padding: 6px; border-radius: 6px; cursor: pointer; transition: background 0.2s; color: ${darkMode ? '#ddd' : '#333'};" onmouseover="this.style.background='${darkMode ? '#444' : '#f0f0f0'}'" onmouseout="this.style.background='transparent'">
                                    <input type="checkbox" id="include-greece" style="margin: 0;">
                                    <span>🇬🇷 Greece</span>
                                </label>
                                <label style="display: flex; align-items: center; gap: 6px; padding: 6px; border-radius: 6px; cursor: pointer; transition: background 0.2s; color: ${darkMode ? '#ddd' : '#333'};" onmouseover="this.style.background='${darkMode ? '#444' : '#f0f0f0'}'" onmouseout="this.style.background='transparent'">
                                    <input type="checkbox" id="include-bulgaria" style="margin: 0;">
                                    <span>🇧🇬 Bulgaria</span>
                                </label>
                                <label style="display: flex; align-items: center; gap: 6px; padding: 6px; border-radius: 6px; cursor: pointer; transition: background 0.2s; color: ${darkMode ? '#ddd' : '#333'};" onmouseover="this.style.background='${darkMode ? '#444' : '#f0f0f0'}'" onmouseout="this.style.background='transparent'">
                                    <input type="checkbox" id="include-slovenia" style="margin: 0;">
                                    <span>🇸🇮 Slovenia</span>
                                </label>
                                <label style="display: flex; align-items: center; gap: 6px; padding: 6px; border-radius: 6px; cursor: pointer; transition: background 0.2s; color: ${darkMode ? '#ddd' : '#333'};" onmouseover="this.style.background='${darkMode ? '#444' : '#f0f0f0'}'" onmouseout="this.style.background='transparent'">
                                    <input type="checkbox" id="include-croatia" style="margin: 0;">
                                    <span>🇭🇷 Croatia</span>
                                </label>
                            </div>
                        </div>
                    </div>
                </div>

                <div style="
                    text-align: center;
                    font-size: 10px;
                    color: ${darkMode ? '#555' : '#999'};
                    margin-top: 12px;
                    padding-top: 8px;
                    border-top: 1px solid ${darkMode ? '#444' : '#eee'};
                ">
                    v1.5.0 • Dec 20, 2026
                </div>
            </div>
        `;

        document.body.appendChild(menu);

        // Tab handling
        const tabButtons = Array.from(menu.querySelectorAll('.vinted-tab-btn'));
        const tabPanels = {
            main: menu.querySelector('#vinted-tab-main'),
            settings: menu.querySelector('#vinted-tab-settings')
        };

        function setActiveTab(tab) {
            activeTab = tab;
            sessionStorage.setItem('vinted_active_tab', tab);
            tabButtons.forEach(btn => {
                const isActive = btn.dataset.tab === tab;
                btn.classList.toggle('vinted-tab-active', isActive);
                btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
            });
            Object.entries(tabPanels).forEach(([key, panel]) => {
                if (!panel) return;
                const isActive = key === tab;
                panel.style.display = isActive ? 'block' : 'none';
                panel.classList.toggle('vinted-tab-panel-active', isActive);
                if (isActive) {
                    // restart animation for repeat visits
                    panel.classList.remove('vinted-tab-panel-animate');
                    void panel.offsetWidth;
                    panel.classList.add('vinted-tab-panel-animate');
                } else {
                    panel.classList.remove('vinted-tab-panel-animate');
                }
            });
        }

        tabButtons.forEach(btn => {
            btn.addEventListener('click', () => setActiveTab(btn.dataset.tab));
        });
        setActiveTab(activeTab);

        // Dark mode toggle
        document.getElementById('vinted-dark-toggle').addEventListener('click', () => {
            darkMode = !darkMode;
            sessionStorage.setItem('vinted_dark_mode', darkMode);
            // Recreate menu to apply theme
            document.getElementById('vinted-filter-menu').remove();
        });

        // Pause/Resume toggle
        const pauseBtn = document.getElementById('vinted-pause-toggle');
        pauseBtn.addEventListener('click', () => {
            isPaused = !isPaused;
            pauseBtn.textContent = isPaused ? '▶' : '⏸';
            pauseBtn.title = isPaused ? 'Resume processing' : 'Pause processing';
            if (isPaused) {
                updateStatusMessage('⏸ Paused');
            } else {
                updateStatusMessage('▶ Resuming...');
                setTimeout(() => updateStatusMessage('Processing items...'), 800);
                applyFilter();
            }
        });

        // Country section collapse toggle
        document.getElementById('vinted-toggle-countries').addEventListener('click', () => {
            countrySectionCollapsed = !countrySectionCollapsed;
            sessionStorage.setItem('vinted_country_collapsed', countrySectionCollapsed);
            const checkboxes = document.getElementById('vinted-country-checkboxes');
            const btn = document.getElementById('vinted-toggle-countries');
            if (countrySectionCollapsed) {
                checkboxes.style.display = 'none';
                btn.textContent = '▶';
            } else {
                checkboxes.style.display = 'grid';
                btn.textContent = '▼';
            }
        });

        // Preset management functions
        function getPresets() {
            const presetsJson = localStorage.getItem('vinted_presets') || '{}';
            return JSON.parse(presetsJson);
        }

        function savePreset(name, data) {
            const presets = getPresets();
            presets[name] = data;
            localStorage.setItem('vinted_presets', JSON.stringify(presets));
            refreshPresetSelect();
        }

        function deletePreset(name) {
            const presets = getPresets();
            delete presets[name];
            localStorage.setItem('vinted_presets', JSON.stringify(presets));
            refreshPresetSelect();
        }

        function loadPreset(name) {
            const presets = getPresets();
            if (presets[name]) {
                // Normalize any stored values to canonical keys
                includedCountries = (presets[name].countries || []).map(c => normalizeCountryName(c));
                sessionStorage.setItem('vinted_included_countries', JSON.stringify(includedCountries));
                // Update checkboxes
                document.querySelectorAll('#vinted-country-checkboxes input[type="checkbox"]').forEach(cb => {
                    const raw = cb.id.replace('include-', '').replace(/-/g, ' ');
                    const key = normalizeCountryName(raw);
                    cb.checked = includedCountries.includes(key);
                });
                applyFilter();
                updateStatusMessage(`Preset "${name}" loaded!`);
            }
        }

        function refreshPresetSelect() {
            const select = document.getElementById('vinted-preset-select');
            const presets = getPresets();
            select.innerHTML = '<option value="">-- Select preset --</option>';
            Object.keys(presets).forEach(name => {
                const option = document.createElement('option');
                option.value = name;
                option.textContent = name;
                select.appendChild(option);
            });
        }

        refreshPresetSelect();

        // Quick save preset
        document.getElementById('vinted-quick-save-preset').addEventListener('click', () => {
            const name = prompt('Enter preset name:', '');
            if (name && name.trim()) {
                savePreset(name.trim(), { countries: includedCountries });
                updateStatusMessage(`Preset "${name}" saved!`);
            }
        });

        // Load preset
        document.getElementById('vinted-load-preset').addEventListener('click', () => {
            const select = document.getElementById('vinted-preset-select');
            if (select.value) {
                loadPreset(select.value);
            }
        });

        // Delete preset
        document.getElementById('vinted-delete-preset').addEventListener('click', () => {
            const select = document.getElementById('vinted-preset-select');
            if (select.value && confirm(`Delete preset "${select.value}"?`)) {
                deletePreset(select.value);
                updateStatusMessage('Preset deleted!');
            }
        });

        // Export presets
        document.getElementById('vinted-export-presets').addEventListener('click', () => {
            const presets = getPresets();
            const json = JSON.stringify(presets, null, 2);
            const blob = new Blob([json], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'vinted-presets.json';
            a.click();
            URL.revokeObjectURL(url);
            updateStatusMessage('Presets exported!');
        });

        // Import presets
        document.getElementById('vinted-import-presets').addEventListener('click', () => {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = 'application/json';
            input.addEventListener('change', (e) => {
                const file = e.target.files[0];
                if (file) {
                    const reader = new FileReader();
                    reader.onload = (ev) => {
                        try {
                            const imported = JSON.parse(ev.target.result);
                            const presets = getPresets();
                            Object.assign(presets, imported);
                            localStorage.setItem('vinted_presets', JSON.stringify(presets));
                            refreshPresetSelect();
                            updateStatusMessage('Presets imported successfully!');
                        } catch (err) {
                            alert('Invalid JSON file!');
                        }
                    };
                    reader.readAsText(file);
                }
            });
            input.click();
        });

        // Reset stats
        document.getElementById('vinted-reset-stats').addEventListener('click', () => {
            if (confirm('Reset all statistics counters?')) {
                // Stats will reset on next filter apply
                updateStatusMessage('Stats reset!');
            }
        });
        const countryCheckboxes = document.querySelectorAll('#vinted-country-checkboxes input[type="checkbox"]');
        countryCheckboxes.forEach(checkbox => {
            checkbox.checked = includedCountries.includes(normalizeCountryName(checkbox.id.replace('include-', '').replace(/-/g, ' ')));
            checkbox.addEventListener('change', () => {
                const raw = checkbox.id.replace('include-', '').replace(/-/g, ' ');
                const countryKey = normalizeCountryName(raw);
                if (checkbox.checked) {
                    if (!includedCountries.includes(countryKey)) {
                        includedCountries.push(countryKey);
                    }
                } else {
                    includedCountries = includedCountries.filter(c => c !== countryKey);
                }
                sessionStorage.setItem('vinted_included_countries', JSON.stringify(includedCountries));
                const includedNames = includedCountries.map(c => c.split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')).join(', ');
                updateStatusMessage(includedCountries.length > 0 ? `Showing only ${includedNames}...` : 'Showing all countries...');
                applyFilter();
            });
        });

        // Filter enable/disable toggle
        const filterToggle = document.getElementById('vinted-filter-toggle');
        filterToggle.addEventListener('change', () => {
            isFilterEnabled = filterToggle.checked;
            sessionStorage.setItem('vinted_filter_enabled', isFilterEnabled);
            
            const slider = document.getElementById('vinted-toggle-slider');
            const knob = slider.querySelector('span');
            const filterOptions = document.getElementById('vinted-filter-options');
            
            if (isFilterEnabled) {
                slider.style.backgroundColor = '#007782';
                knob.style.left = '27px';
                filterOptions.style.opacity = '1';
                filterOptions.style.pointerEvents = 'auto';
                updateStatusMessage('Filter enabled. Processing items...');
                applyFilter();
            } else {
                slider.style.backgroundColor = '#ccc';
                knob.style.left = '3px';
                filterOptions.style.opacity = '0.5';
                filterOptions.style.pointerEvents = 'none';
                updateStatusMessage('Filter disabled. Browsing normally.');
                // Reset all items to normal visibility
                resetAllItems();
            }
        });

        // Toggle menu minimize/expand
        let isMinimized = false;
        document.getElementById('vinted-toggle-menu').addEventListener('click', () => {
            isMinimized = !isMinimized;
            const content = document.getElementById('vinted-menu-content');
            const toggleBtn = document.getElementById('vinted-toggle-menu');
            const hiddenCount = Array.from(processedItems.values()).filter(item => item.country && includedCountries.length > 0 && !includedCountries.includes(item.country)).length;
            if (isMinimized) {
                content.style.display = 'none';
                toggleBtn.textContent = `+${hiddenCount > 0 ? ` (${hiddenCount})` : ''}`;
                toggleBtn.title = 'Expand';
                menu.style.minWidth = 'auto';
                menu.style.width = '200px';
            } else {
                content.style.display = 'block';
                toggleBtn.textContent = `−${hiddenCount > 0 ? ` (${hiddenCount})` : ''}`;
                toggleBtn.title = 'Minimize (Alt+V)';
                menu.style.minWidth = '280px';
                menu.style.width = 'auto';
            }
        });

        // Keyboard shortcut: Alt+V to toggle menu
        document.addEventListener('keydown', (e) => {
            if (e.altKey && e.key === 'v') {
                const toggleBtn = document.getElementById('vinted-toggle-menu');
                if (toggleBtn) toggleBtn.click();
            }
        });

        // Clear cache button
        document.getElementById('vinted-clear-cache').onclick = () => {
            if (confirm('Clear all cached item data? This will re-process all items.')) {
                processedItems.clear();
                queue.length = 0;
                clearItemCache();
                updateStatusMessage('Cache cleared. Rescanning items...');
                updateQueueStatus();
                applyFilter();
            }
        };

        // Make menu draggable
        let isDragging = false;
        let currentX, currentY, initialX, initialY;
        const header = menu.querySelector('div:first-child');

        header.style.cursor = 'move';
        header.addEventListener('mousedown', dragStart);
        document.addEventListener('mousemove', drag);
        document.addEventListener('mouseup', dragEnd);

        function dragStart(e) {
            if (e.target.id === 'vinted-toggle-menu') return;
            initialX = e.clientX - menu.offsetLeft;
            initialY = e.clientY - menu.offsetTop;
            if (e.target === header || header.contains(e.target)) {
                isDragging = true;
            }
        }

        function drag(e) {
            if (isDragging) {
                e.preventDefault();
                currentX = e.clientX - initialX;
                currentY = e.clientY - initialY;
                menu.style.left = currentX + 'px';
                menu.style.top = currentY + 'px';
                menu.style.right = 'auto';
            }
        }

        function dragEnd() {
            isDragging = false;
        }

        // Handle window resize to adjust menu height responsively
        window.addEventListener('resize', () => {
            const maxHeight = Math.max(window.innerHeight * 0.5, 300);
            menu.style.maxHeight = maxHeight + 'px';
        });
    }

    function updateStatusMessage(message) {
        const statusEl = document.getElementById('vinted-status-message');
        if (statusEl) {
            statusEl.textContent = message;
        }
    }

    // Flagged seller badge handling
    function updateAllItemsForSeller(seller) {
        // Update all items from this seller
        processedItems.forEach(item => {
            if (item.seller === seller) {
                updateSellerFlagBadge(item);
            }
        });
    }

    function updateSellerFlagBadge(item) {
        if (!item?.element || !item?.seller) return;
        let badge = item.element.querySelector('.vinted-flag-badge');
        const isFlagged = flaggedSellers.has(item.seller);
        if (!badge) {
            badge = document.createElement('button');
            badge.className = 'vinted-flag-badge';
            badge.style.cssText = `
                position: absolute;
                top: 36px;
                left: 8px;
                background: ${isFlagged ? 'linear-gradient(135deg, #ffb74d 0%, #ff9800 100%)' : 'linear-gradient(135deg, rgba(255,255,255,0.95) 0%, rgba(248,249,250,0.95) 100%)'};
                color: ${isFlagged ? 'white' : '#333'};
                border: 2px solid ${isFlagged ? '#ff9800' : '#007782'};
                padding: 3px 7px;
                font-size: 11px;
                border-radius: 8px;
                cursor: pointer;
                z-index: 12;
                box-shadow: 0 2px 8px rgba(0,0,0,0.15);
            `;
            badge.addEventListener('click', (e) => {
                e.preventDefault();
                const sellerToUpdate = item.seller;
                if (flaggedSellers.has(sellerToUpdate)) {
                    flaggedSellers.delete(sellerToUpdate);
                } else {
                    flaggedSellers.add(sellerToUpdate);
                }
                localStorage.setItem('vinted_flagged_sellers', JSON.stringify(Array.from(flaggedSellers)));
                // Update all items from this seller
                updateAllItemsForSeller(sellerToUpdate);
            });
            item.element.style.position = 'relative';
            item.element.appendChild(badge);
        }
        badge.textContent = isFlagged ? '🚩' : '🏷️';
        badge.title = (isFlagged ? 'Unflag seller ' : 'Flag seller ') + (item.seller || '');
        badge.style.background = isFlagged ? 'linear-gradient(135deg, #ffb74d 0%, #ff9800 100%)' : 'linear-gradient(135deg, rgba(255,255,255,0.95) 0%, rgba(248,249,250,0.95) 100%)';
        badge.style.borderColor = isFlagged ? '#ff9800' : '#007782';
        badge.style.color = isFlagged ? 'white' : '#333';
    }

    /* =========================
       Scan items
    ========================== */

    function scanItems() {
        // Don't scan if filter is disabled or paused
        if (!isFilterEnabled || isPausedForCaptcha || isWaitingForEnglish || !englishCheckComplete || isPaused) return;

        const items = document.querySelectorAll(
            '[role="presentation"]:has(a[href*="/items/"]), [data-testid^="product-item"], [data-testid*="item"], a[href*="/items/"], [class*="ItemBox"], [class*="item-box"], [class*="feed-grid"] a[href*="/items/"], [class*="ProductCard"], [class*="product-card"]'
        );

        refreshItemSellerMap(items);

        items.forEach(el => {
            const link = el.closest('a[href*="/items/"]') || el.querySelector('a[href*="/items/"]');
            if (!link) return;

            const match = link.href.match(/\/items\/(\d+)/);
            if (!match) return;

            const itemId = match[1];
            if (processedItems.has(itemId)) return;

            const overlay = document.createElement('div');
            overlay.textContent = '⏳ Loading...';
            overlay.style.cssText = `
                position: absolute;
                top: 8px;
                left: 8px;
                background: linear-gradient(135deg, rgba(255,255,255,0.95) 0%, rgba(248,249,250,0.95) 100%);
                padding: 6px 10px;
                font-size: 11px;
                font-weight: 500;
                border-radius: 8px;
                border: 2px solid #007782;
                pointer-events: none;
                box-shadow: 0 2px 8px rgba(0,0,0,0.15);
                z-index: 10;
                color: #007782;
                font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
                backdrop-filter: blur(4px);
                transition: all 0.3s ease;
            `;

            el.style.position = 'relative';
            el.appendChild(overlay);

            const itemData = {
                id: itemId,
                element: el,
                overlay: overlay,
                country: '',
                seller: '',
                sellerId: itemSellerMap.get(itemId) || ''
            };

            processedItems.set(itemId, itemData);
            // Load cached items instantly without queueing.
            const cachedData = getCachedItem(itemId);
            const sellerData = itemData.sellerId ? getSellerLocation(itemData.sellerId) : null;
            if (cachedData) {
                if (!itemData.sellerId && cachedData.sellerId) itemData.sellerId = cachedData.sellerId;
                applyCachedLocation(itemData, cachedData);
            } else if (sellerData) {
                // Same seller was already resolved: apply instantly to this newly scanned item.
                applyCachedLocation(itemData, sellerData);
            } else {
                queue.push(itemData);
            }
        });

        updateQueueStatus();
    }

    /* =========================
       Cache functions
    ========================== */

    function getCachedItem(itemId) {
        try {
            const cached = localStorage.getItem(CACHE_PREFIX + itemId);
            if (!cached) return null;
            const data = JSON.parse(cached);
            // Strict: only accept entries created by the seller-profile method.
            if (data && data.source === 'profile' && data.sellerId && (data.displayCountry || data.country)) {
                return data;
            }
        } catch (e) {
            console.warn('Error reading from cache:', e);
        }
        return null;
    }

    function setCachedItem(itemId, displayCountry, city, username = '', sellerId = '') {
        try {
            const normalized = normalizeCountryName(displayCountry);
            const data = {
                country: normalized,
                displayCountry,
                city,
                username,
                sellerId,
                source: 'profile',
                timestamp: Date.now()
            };
            localStorage.setItem(CACHE_PREFIX + itemId, JSON.stringify(data));
        } catch (e) {
            console.warn('Error writing to cache:', e);
        }
    }

    function getSellerLocation(sellerId) {
        if (!sellerId) return null;
        return sellerLocations.get(sellerId) || null;
    }

    function setSellerLocation(sellerId, displayCountry, city, username = '') {
        const data = {
            sellerId,
            country: normalizeCountryName(displayCountry),
            displayCountry,
            city,
            username,
            source: 'profile',
            timestamp: Date.now()
        };
        sellerLocations.set(sellerId, data);
        try {
            localStorage.setItem(SELLER_CACHE_PREFIX + sellerId, JSON.stringify(data));
        } catch (e) {
            console.warn('Error writing seller location to cache:', e);
        }
        return data;
    }

    function clearItemCache() {
        sellerLocations.clear();
        try {
            const keys = Object.keys(localStorage);
            keys.forEach(key => {
                if (key.startsWith(CACHE_PREFIX) || key.startsWith(SELLER_CACHE_PREFIX)) {
                    localStorage.removeItem(key);
                }
            });
        } catch (e) {
            console.warn('Error clearing cache:', e);
        }
    }

    /* =========================
       API processing
    ========================== */

    // Extract the seller profile ID from an item page without grabbing the logged-in viewer's own ID.
    function extractSellerId(itemHtml, itemId) {
        // Vinted's Next.js payload escapes quotes as \" inside script text.
        const html = String(itemHtml).replace(/\\"/g, '"').replace(/\\u0026/g, '&');
        const id = String(itemId);

        // Prefer fields explicitly tied to this item id.
        const boundPatterns = [
            new RegExp('"itemId":' + id + ',\\s*"sellerId":(\\d+)'),
            new RegExp('"item_id":"' + id + '",\\s*"seller_id":"?(\\d+)"?'),
            new RegExp('"item_id":' + id + ',\\s*"seller_id":(\\d+)'),
            new RegExp('"id":"' + id + '"[^}]{0,500}"seller_id":"(\\d+)"')
        ];
        for (const re of boundPatterns) {
            const m = html.match(re);
            if (m) return m[1];
        }

        // Your own user id appears many times; collect it so we never treat it as the seller.
        const viewerIds = new Set();
        const viewerPatterns = [/'?"userId"?:\s*"?(\d+)"?/g, /targetingKey":"?(\d+)"?/g];
        viewerPatterns.forEach((re) => {
            let m;
            while ((m = re.exec(html)) !== null) viewerIds.add(m[1]);
        });

        // Seller ids in component data.
        const generalRe = /"(?:sellerId|seller_id)":\s*"?(\d+)"?/g;
        let m;
        while ((m = generalRe.exec(html)) !== null) {
            if (!viewerIds.has(m[1])) return m[1];
        }

        // Last resort: member links, excluding the logged-in viewer.
        const memberRe = /\/member\/(\d+)/g;
        let member;
        let lastMember = null;
        while ((member = memberRe.exec(html)) !== null) {
            if (!viewerIds.has(member[1])) lastMember = member[1];
        }
        return lastMember;
    }

    // Apply cached location to an item immediately (no network request needed).
    function applyCachedLocation(item, cachedData, skipFinalize = false) {
        const countryKey = normalizeCountryName(cachedData.country || cachedData.displayCountry || '');
        const displayCountry = cachedData.displayCountry || cachedData.country || 'Unknown';
        const city = cachedData.city || '';
        const flag = countryToFlag[countryKey] || '🏳️';

        item.country = countryKey;
        item.seller = cachedData.username || '';
        item.overlay.textContent = city
            ? `${flag} ${displayCountry}, ${city}`
            : `${flag} ${displayCountry}`;

        item.overlay.style.background = 'linear-gradient(135deg, rgba(76,175,80,0.95) 0%, rgba(56,142,60,0.95) 100%)';
        item.overlay.style.color = 'white';
        item.overlay.style.borderColor = '#4caf50';
        item.overlay.style.fontSize = '10px';
        item.overlay.style.padding = '5px 9px';

        updateSellerFlagBadge(item);
        if (!skipFinalize) {
            applyFilter();
            updateQueueStatus();
        }
    }

    // Apply one seller's location to ALL of that seller's items at once.
    function applySellerLocationToItems(sellerId, data) {
        let applied = 0;
        processedItems.forEach(item => {
            if (item.sellerId === sellerId && !item.country) {
                item.sellerId = sellerId;
                setCachedItem(item.id, data.displayCountry || data.country, data.city, data.username, sellerId);
                applyCachedLocation(item, data, true);
                applied++;
            }
        });

        for (let i = queue.length - 1; i >= 0; i--) {
            if (queue[i].sellerId === sellerId) queue.splice(i, 1);
        }

        if (applied > 0) {
            const where = data.city ? `${data.displayCountry}, ${data.city}` : data.displayCountry;
            console.log(`[Vinted Filter] Applied ${where} to all ${applied} item(s) from seller ${sellerId}`);
        }
        applyFilter();
        updateQueueStatus();
    }

    // Put all unresolved items from a seller back in the queue after a failed fetch.
    function requeueSellerItems(sellerId, front = false) {
        processedItems.forEach(item => {
            if (item.sellerId === sellerId && !item.country && !queue.includes(item)) {
                if (front) queue.unshift(item);
                else queue.push(item);
            }
        });
        updateQueueStatus();
    }

    // Map item ids to seller ids directly from the catalog page's embedded payload.
    function buildItemSellerMap() {
        const html = ((document.documentElement && document.documentElement.innerHTML) || '')
            .replace(/\\"/g, '"')
            .replace(/\\u0026/g, '&');
        const starts = [];
        const itemRe = /"productItem":\{"id":(\d+)/g;
        let m;
        while ((m = itemRe.exec(html)) !== null) {
            starts.push({ pos: m.index, id: m[1] });
        }
        const userRe = /"user":\{"id":(\d+)/;
        const map = new Map();
        starts.forEach((entry, i) => {
            const end = i + 1 < starts.length ? starts[i + 1].pos : Math.min(html.length, entry.pos + 10000);
            const u = html.slice(entry.pos, end).match(userRe);
            if (u) map.set(entry.id, u[1]);
        });
        return map;
    }

    // Rebuild the map only when the visible item list changes (infinite scroll / navigation).
    function refreshItemSellerMap(items) {
        const ids = [];
        items.forEach((el, i) => {
            if (i < 3 || i >= items.length - 3) {
                const link = el.closest('a[href*="/items/"]') || el.querySelector('a[href*="/items/"]');
                const match = link && link.href.match(/\/items\/(\d+)/);
                if (match) ids.push(match[1]);
            }
        });
        const stamp = items.length + ':' + ids.join(',');
        if (stamp !== sellerMapStamp) {
            sellerMapStamp = stamp;
            itemSellerMap = buildItemSellerMap();
        }
    }

    const fetchPage = async (url) => {
        const response = await fetch(url, { credentials: 'include' });
        if (response.status === 403 || response.status === 429) {
            return { blocked: true, status: response.status, response };
        }
        if (!response.ok) return { ok: false, status: response.status, response };
        const text = await response.text();
        return { ok: true, status: response.status, text, response };
    };

    const parseLocationText = (text) => {
        if (!text) return { city: '', countryRaw: 'Unknown' };
        const cleaned = String(text).replace(/\s+/g, ' ').trim();
        const parts = cleaned.split(',').map(p => p.trim()).filter(Boolean);
        if (parts.length === 0) return { city: '', countryRaw: 'Unknown' };
        if (parts.length === 1) return { city: '', countryRaw: parts[0] };
        return {
            city: parts.slice(0, -1).join(', '),
            countryRaw: parts[parts.length - 1]
        };
    };

    // Parse the seller location from a seller profile page.
    function parseSellerLocation(profileHtml, sellerId, profileUrl) {
        const doc = new DOMParser().parseFromString(profileHtml, 'text/html');
        const locationEl = doc.querySelector('[data-testid="profile-location-info--content"]');
        let locationText = (locationEl && locationEl.textContent || '').trim();

        if (!locationText) {
            const m = profileHtml.match(/data-testid="profile-location-info--content"[^>]*>([^<]+)</i);
            if (m) {
                const ta = document.createElement('textarea');
                ta.innerHTML = m[1];
                locationText = ta.value.replace(/\s+/g, ' ').trim();
            }
        }

        let displayCountry = 'Unknown';
        let city = '';
        if (locationText) {
            const parsed = parseLocationText(locationText);
            displayCountry = parsed.countryRaw;
            city = parsed.city;
        } else {
            console.warn('[Vinted Filter] Could not find seller location on profile page:', profileUrl);
        }

        const usernameMatch = profileHtml.match(/\"login\"\s*:\s*\"([^\"]+)\"/) || profileHtml.match(/\\"login\\"\s*:\s*\\"([^\\"]+)\\"/);
        const username = usernameMatch ? usernameMatch[1] : '';

        console.log('[Vinted Filter] Seller', sellerId, '->', displayCountry + (city ? ', ' + city : ''));
        return {
            sellerId,
            displayCountry,
            country: normalizeCountryName(displayCountry),
            city,
            username,
            source: 'profile',
            timestamp: Date.now()
        };
    }

    // Resolve a seller's location ONCE, then apply it to all of that seller's items.
    async function fetchSellerLocation(sellerId) {
        if (!sellerId) return null;

        const cached = getSellerLocation(sellerId);
        if (cached) {
            applySellerLocationToItems(sellerId, cached);
            return cached;
        }

        // Another item from this seller is already fetching the same profile.
        if (sellerFetchesInFlight.has(sellerId)) return null;
        sellerFetchesInFlight.add(sellerId);

        try {
            const profileUrl = `https://${location.hostname}/member/${sellerId}`;
            const profilePage = await fetchPage(profileUrl);

            if (profilePage.blocked) {
                const is403 = profilePage.status === 403;
                isPausedForCaptcha = is403;
                const warningEl = document.getElementById('vinted-captcha-warning');
                if (warningEl) warningEl.style.display = is403 ? 'block' : 'none';
                if (is403) {
                    console.log('[Vinted Filter] Access blocked (403) while fetching seller profile. Opening captcha popup...');
                    openCaptchaPopup(profileUrl);
                    requeueSellerItems(sellerId, true);
                } else {
                    markRateLimited(10000);
                    setTimeout(() => requeueSellerItems(sellerId), 10000);
                }
                return null;
            }

            if (!profilePage.ok) {
                console.warn('[Vinted Filter] Failed to fetch seller profile:', sellerId, profilePage.status);
                setTimeout(() => requeueSellerItems(sellerId), 3000);
                return null;
            }

            const data = parseSellerLocation(profilePage.text, sellerId, profileUrl);
            setSellerLocation(sellerId, data.displayCountry, data.city, data.username);
            applySellerLocationToItems(sellerId, data);
            return data;
        } finally {
            sellerFetchesInFlight.delete(sellerId);
        }
    }

    // Fetch and apply seller location for one item.
    async function processItem(item) {
        const cachedData = getCachedItem(item.id);
        if (cachedData) {
            if (!item.sellerId && cachedData.sellerId) item.sellerId = cachedData.sellerId;
            applyCachedLocation(item, cachedData);
            return;
        }

        try {
            let sellerId = item.sellerId;

            if (!sellerId) {
                // Fallback: only when the catalog payload did not include the seller id.
                const itemPage = await fetchPage(`https://${location.hostname}/items/${item.id}`);

                if (itemPage.blocked) {
                    const is403 = itemPage.status === 403;
                    isPausedForCaptcha = is403;
                    const warningEl = document.getElementById('vinted-captcha-warning');
                    if (warningEl) warningEl.style.display = is403 ? 'block' : 'none';
                    if (is403) {
                        queue.unshift(item);
                        console.log('[Vinted Filter] Access blocked (403) while fetching item page. Opening captcha popup...');
                        openCaptchaPopup(`https://${location.hostname}/items/${item.id}`);
                    } else {
                        markRateLimited(10000);
                        setTimeout(() => queue.push(item), 10000);
                    }
                    return;
                }
                if (!itemPage.ok) {
                    console.warn('[Vinted Filter] Failed to fetch item page:', item.id, itemPage.status);
                    return;
                }

                sellerId = extractSellerId(itemPage.text, item.id);
                if (!sellerId) {
                    console.warn('[Vinted Filter] Could not find seller profile ID for item:', item.id);
                    return;
                }
                console.log('[Vinted Filter] Item', item.id, '-> seller profile ID', sellerId);
            }

            item.sellerId = sellerId;
            await fetchSellerLocation(sellerId);
        } catch (e) {
            console.error('Error fetching item:', item.id, e);
            queue.unshift(item);
        }
    }

    // Scheduler: launch up to MAX_CONCURRENT_FETCHES items at once.
    async function processQueue() {
        if (!isFilterEnabled || isPausedForCaptcha || isWaitingForEnglish || !englishCheckComplete || isPaused) return;
        if (rateLimitUntil > Date.now()) return;

        while (activeFetches < MAX_CONCURRENT_FETCHES && queue.length > 0) {
            const item = queue.shift();
            activeFetches++;
            processItem(item).finally(() => {
                activeFetches--;
                updateQueueStatus();
            });
        }
    }
    /* =========================
       Filtering & status
    ========================== */

    function applyFilter() {
        // Skip filtering if disabled
        if (!isFilterEnabled) {
            resetAllItems();
            return;
        }

        let matches = 0;
        let total = 0;

        processedItems.forEach(item => {
            if (!item.country) return;
            total++;

            const match = includedCountries.length === 0 || includedCountries.includes(item.country);

            item.element.style.opacity = match ? '1' : '0.1';
            item.element.style.filter = match ? 'none' : 'grayscale(100%)';
            item.element.style.transition = 'opacity 0.3s ease, filter 0.3s ease';

            if (match) matches++;
        });

        // Update match count
        const matchNumberEl = document.getElementById('vinted-match-number');
        if (matchNumberEl) {
            matchNumberEl.textContent = matches;
            // Animate the number change
            matchNumberEl.style.transform = 'scale(1.2)';
            setTimeout(() => {
                matchNumberEl.style.transform = 'scale(1)';
            }, 200);
        }

        // Update total count
        const totalNumberEl = document.getElementById('vinted-total-number');
        if (totalNumberEl) {
            totalNumberEl.textContent = total;
        }

        // Update progress bar
        updateProgressBar();
    }

    function resetAllItems() {
        // Reset all items to normal visibility and remove overlays when filter is disabled
        processedItems.forEach(item => {
            item.element.style.opacity = '1';
            item.element.style.filter = 'none';
            item.element.style.transition = 'opacity 0.3s ease, filter 0.3s ease';
            
            // Remove the country overlay
            if (item.overlay && item.overlay.parentNode) {
                item.overlay.remove();
            }
        });
        
        // Clear processed items and queue
        processedItems.clear();
        queue.length = 0;
        
        // Update counters
        const matchNumberEl = document.getElementById('vinted-match-number');
        const totalNumberEl = document.getElementById('vinted-total-number');
        // Duplicates stat removed in 1.4.1.1
        const queueNumberEl = document.getElementById('vinted-queue-number');
        if (matchNumberEl) matchNumberEl.textContent = '-';
        if (totalNumberEl) totalNumberEl.textContent = '-';
        // No duplicates counter to reset
        if (queueNumberEl) queueNumberEl.textContent = '0';
        
        // Hide progress bar
        const progressContainer = document.getElementById('vinted-progress-bar-container');
        if (progressContainer) progressContainer.style.display = 'none';
    }

    function updateRateLimitStatus(refreshQueue = false) {
        const el = document.getElementById('vinted-rate-limit-status');
        const remaining = Math.ceil((rateLimitUntil - Date.now()) / 1000);
        if (remaining > 0) {
            if (el) {
                el.style.display = 'block';
                el.textContent = `⚠️ Rate limited by Vinted — retrying in ${remaining}s...`;
            }
            return true;
        }
        const wasActive = rateLimitUntil > 0;
        rateLimitUntil = 0;
        if (el) {
            el.style.display = 'none';
            el.textContent = '';
        }
        if (wasActive && refreshQueue) updateQueueStatus();
        return false;
    }

    function markRateLimited(delayMs = 10000) {
        rateLimitUntil = Date.now() + delayMs;
        updateRateLimitStatus();
        updateQueueStatus();
    }

    function updateQueueStatus() {
        const queueNumberEl = document.getElementById('vinted-queue-number');
        if (queueNumberEl) {
            queueNumberEl.textContent = queue.length;
            // Animate if queue is active
            if (queue.length > 0) {
                queueNumberEl.style.animation = 'pulse 1s infinite';
            } else {
                queueNumberEl.style.animation = 'none';
            }
        }

        // Show the rate-limit countdown below the queue count.
        const isRateLimited = updateRateLimitStatus();

        // Update status message
        if (isPaused) {
            updateStatusMessage('⏸ Paused');
            updateProgressBar();
            return;
        }
        if (isRateLimited) {
            const seconds = Math.ceil((rateLimitUntil - Date.now()) / 1000);
            updateStatusMessage(`⏳ Rate limited — retrying in ${seconds}s (${queue.length} item${queue.length !== 1 ? 's' : ''} in queue)`);
        } else if (queue.length > 0) {
            updateStatusMessage(`Processing ${queue.length} item${queue.length !== 1 ? 's' : ''}...`);
        } else if (processedItems.size > 0) {
            const processedCount = Array.from(processedItems.values()).filter(item => item.country).length;
            updateStatusMessage(`✓ Processed ${processedCount} item${processedCount !== 1 ? 's' : ''}`);
        }

        updateProgressBar();
    }

    function updateProgressBar() {
        const progressContainer = document.getElementById('vinted-progress-bar-container');
        const progressBar = document.getElementById('vinted-progress-bar');

        if (!progressContainer || !progressBar) return;

        const total = processedItems.size;
        const processed = Array.from(processedItems.values()).filter(item => item.country).length;

        if (total > 0) {
            const percentage = (processed / total) * 100;
            progressBar.style.width = percentage + '%';
            progressContainer.style.display = 'block';
        } else {
            progressContainer.style.display = 'none';
        }
    }

    /* =========================
       Language Check
    ========================== */

    function checkLanguage() {
        const warningEl = document.getElementById('vinted-language-warning');
        if (!warningEl) {
            // If menu doesn't exist yet, wait a bit and check again
            return false;
        }

        let isEnglish = false;

        // Method 0: Check <html lang="..."> attribute first (preferred)
        try {
            const htmlLang = document.documentElement && document.documentElement.getAttribute && document.documentElement.getAttribute('lang');
            if (htmlLang && htmlLang.toLowerCase().startsWith('en')) {
                isEnglish = true;
            }
        } catch (e) {
            // ignore
        }

        // Method 1: Check meta tags for content="en" or content starting with en
        if (!isEnglish) {
            try {
                const metas = Array.from(document.querySelectorAll('meta'));
                for (const m of metas) {
                    const content = (m.getAttribute('content') || '').toLowerCase().trim();
                    if (!content) continue;

                    // Common formats: "en", "en-US", "en; charset=utf-8"
                    if (content === 'en' || content.startsWith('en-') || content.split(/[;,]/)[0].trim() === 'en') {
                        isEnglish = true;
                        break;
                    }

                    const name = (m.getAttribute('name') || '').toLowerCase();
                    const http = (m.getAttribute('http-equiv') || '').toLowerCase();
                    if ((name === 'content-language' || http === 'content-language' || name === 'language' || name === 'locale') && content.startsWith('en')) {
                        isEnglish = true;
                        break;
                    }
                }
            } catch (e) {
                // ignore DOM errors
            }
        }

        // Method 2: Check URL parameter as a fallback (e.g., ?locale=en)
        if (!isEnglish) {
            const urlParams = new URLSearchParams(window.location.search);
            const locale = urlParams.get('locale');
            if (locale && locale.toLowerCase().startsWith('en')) {
                isEnglish = true;
            }
        }

        // Handle language state
        if (isEnglish) {
            // English detected
            if (isWaitingForEnglish) {
                isWaitingForEnglish = false;
                englishCheckComplete = true;
                warningEl.style.display = 'none';
                updateStatusMessage('✓ English detected. Starting to process items...');

                // Clear any existing items and restart fresh
                processedItems.clear();
                queue.length = 0;

                // Small delay before resuming
                setTimeout(() => {
                    updateStatusMessage('Ready to filter items...');
                }, 1500);
            } else {
                // Already in English, just hide warning
                warningEl.style.display = 'none';
                if (!englishCheckComplete) {
                    englishCheckComplete = true;
                }
            }
        } else {
            // Not English - show warning
            if (!isWaitingForEnglish) {
                isWaitingForEnglish = true;
                englishCheckComplete = false;
                updateStatusMessage('⚠️ Please switch to English to use this filter');
            }
            warningEl.style.display = 'block';
        }

        return isEnglish;
    }

    // Track navigation changes (SPA navigation)
    let lastUrl = location.href;
    const urlObserver = new MutationObserver(() => {
        const url = location.href;
        if (url !== lastUrl) {
            lastUrl = url;
            // Reset English check on navigation
            if (isWaitingForEnglish) {
                englishCheckComplete = false;
            }
        }
    });
    urlObserver.observe(document, { subtree: true, childList: true });

    /* =========================
       CSS Animations
    ========================== */

    function injectStyles() {
        if (document.getElementById('vinted-filter-styles')) return;

        const style = document.createElement('style');
        style.id = 'vinted-filter-styles';
        style.textContent = `
            @keyframes pulse {
                0%, 100% { opacity: 1; }
                50% { opacity: 0.6; }
            }
            @keyframes slideIn {
                from {
                    opacity: 0;
                    transform: translateX(20px);
                }
                to {
                    opacity: 1;
                    transform: translateX(0);
                }
            }
            #vinted-filter-menu {
                animation: slideIn 0.4s ease-out;
            }
            #vinted-country-select:hover {
                transform: translateY(-1px);
            }
            #vinted-country-select:active {
                transform: translateY(0);
            }
            .vinted-tab-btn {
                flex: 1;
                padding: 10px;
                border-radius: 10px;
                border: 2px solid #007782;
                background: rgba(0,120,130,0.08);
                color: #007782;
                font-weight: 600;
                cursor: pointer;
                transition: background 0.2s, color 0.2s, transform 0.1s;
            }
            .vinted-tab-btn:hover { background: rgba(0,120,130,0.14); }
            .vinted-tab-btn:active { transform: translateY(1px); }
            .vinted-tab-active {
                background: linear-gradient(135deg, #007782, #00a8b5);
                color: white;
                box-shadow: 0 4px 12px rgba(0,119,130,0.35);
            }
            .vinted-tab-panel {
                opacity: 1;
            }
            .vinted-tab-panel-active { animation: vintedTabFade 0.28s ease; }
            .vinted-tab-panel-animate { animation: vintedTabFade 0.28s ease; }
            @keyframes vintedTabFade {
                from {
                    opacity: 0;
                    transform: translateY(6px);
                }
                to {
                    opacity: 1;
                    transform: translateY(0);
                }
            }
        `;
        document.head.appendChild(style);
    }

    /* =========================
       Timers
    ========================== */

    injectStyles();

    // Initial language check on load
    function initialLanguageCheck() {
        const isEnglish = checkLanguage();
        if (!isEnglish) {
            isWaitingForEnglish = true;
            englishCheckComplete = false;
        } else {
            englishCheckComplete = true;
        }
    }

    // Wait a bit for page to load before first check
    setTimeout(initialLanguageCheck, 1000);

    setInterval(createMenu, 1000);
    setInterval(scanItems, 2000);
    setInterval(processQueue, 200);
    setInterval(() => updateRateLimitStatus(true), 1000);
    setInterval(checkLanguage, 2000); // Check language every 2 seconds

})();
