// ==UserScript==
// @name         WME Quick HN RPP Importer for NP
// @namespace    https://greasyfork.org/users/1087400
// @version      1.2.8.5
// @description  Quickly add house numbers based on open data sources of house numbers. Supports loading from URLs and file formats: GeoJSON, KML, KMZ, GML, GPX, WKT, ZIP (Shapefile)
// @author       kid4rm90s
// @include      /^https:\/\/(www|beta)\.waze\.com\/(?!user\/)(.{2,6}\/)?editor.*$/
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @license      MIT
// @connect      greasyfork.org
// @connect      geonep.com.np
// @require      https://cdn.jsdelivr.net/npm/@turf/turf@7.2.0/turf.min.js
// @require      https://cdnjs.cloudflare.com/ajax/libs/proj4js/2.19.10/proj4.min.js
// @require      https://update.greasyfork.org/scripts/524747/GeoKMLer.js
// @require      https://update.greasyfork.org/scripts/527113/GeoKMZer.js
// @require      https://update.greasyfork.org/scripts/523986/GeoWKTer.js
// @require      https://update.greasyfork.org/scripts/523870/GeoGPXer.js
// @require      https://update.greasyfork.org/scripts/526229/GeoGMLer.js
// @require      https://update.greasyfork.org/scripts/526996/GeoSHPer.js
// @require      https://update.greasyfork.org/scripts/560385/WazeToastr.js
// @require      https://update.greasyfork.org/scripts/597539/WME%20Key%20Codes.js
// @require https://update.greasyfork.org/scripts/565546/Preeti%20to%20Unicode%20Converter.js
// @downloadURL https://update.greasyfork.org/scripts/566190/WME%20Quick%20HN%20Importer%20for%20NP.user.js
// @updateURL https://update.greasyfork.org/scripts/566190/WME%20Quick%20HN%20Importer%20for%20NP.meta.js

// ==/UserScript==

/* global getWmeSdk, turf, proj4, WazeToastr, WMEKeyCodes, GeoKMLer, GeoKMZer, GeoWKTer, GeoGPXer, GeoGMLer, GeoSHPer, preeti, GM_info, GM_xmlhttpRequest, unsafeWindow */
// Original Author: Glodenox (https://greasyfork.org/en/scripts/421430-wme-quick-hn-importer) and JS55CT for WME GEOFILE (https://greasyfork.org/en/scripts/540764-wme-geofile) script. Modified by kid4rm90s for Quick HN Importer for Nepal with additional features.
(function main() {
  ('use strict');
  const updateMessage = `<strong>✨New in v1.2.8.5:</strong><br>
- ⚡Migrated to WME SDK async mode (<code>mode: 'async'</code>) and removed all legacy <code>W.model</code> usage via <code>fetchHouseNumbers</code>.<br>
- 🏡Added full <b>RPP</b> support with <b>HN / RPP / Auto</b> add modes (sidebar + shortcut): Auto mode creates HNs for plain/hyphenated numbers (<code>10</code>, <code>261-1</code>) and RPPs for slash numbers (<code>301/60-1</code>, <code>200/1</code>), including in Autofill.<br>
- 📍RPP entry points automatically snap to the nearest segment (including non-drivable segments) via Turf.js, with optional auto-lock rank (L1–L6) and RPP-only duplicate detection.<br>
- 👁️Added a WME Layer Switcher checkbox for this layer, Residential Places layer check/quick-enable, and click-through transparent circles behind added RPPs.<br>
- 🎨Redesigned sidebar, offset dialog, and import modal with WME light/dark theme tokens.<br>
- ⌨️Integrated <code>WME Key Codes</code> (shortcuts default to unassigned so you can set your own in WME Settings).<br>
- 📦Improved KML/KMZ/GML/GPX and multi-shapefile ZIP parsing, plus consistent street name normalization.<br>
<br>
<strong>If you like this script, please consider rating it on GreasyFork!</strong>`;
  const scriptName = GM_info.script.name;
  const scriptVersion = GM_info.script.version;
  const downloadUrl = 'https://update.greasyfork.org/scripts/566190/WME%20Quick%20HN%20Importer%20for%20NP.user.js';
  const forumURL = 'https://greasyfork.org/en/scripts/566190-wme-quick-hn-importer-for-np/feedback';

let wmeSDK;
const LAYER_NAME = 'Quick HN importer for NP';
let db; // IndexedDB database instance
let debug = false; // Enable debug logging

// Cleanup manager to prevent memory leaks
let cleanup = {
  eventCleanups: [],
  observers: [],
  
  addEvent: (cleanupFn) => {
    if (cleanupFn && typeof cleanupFn === 'function') {
      cleanup.eventCleanups.push(cleanupFn);
    }
  },
  
  addObserver: (observer) => {
    if (observer) {
      cleanup.observers.push(observer);
    }
  },
  
  all: async () => {
    // Clean up all event listeners
    cleanup.eventCleanups.forEach(fn => {
      try {
        fn();
      } catch (e) {
        log('Error cleaning up event listener: ' + e);
      }
    });
    cleanup.eventCleanups = [];
    
    // Disconnect all observers
    cleanup.observers.forEach(obs => {
      try {
        obs.disconnect();
      } catch (e) {
        log('Error disconnecting observer: ' + e);
      }
    });
    cleanup.observers = [];
    
    // Stop layer tracking
    if (wmeSDK) {
      try {
        wmeSDK.Events.stopLayerEventsTracking({ layerName: LAYER_NAME });
      } catch (e) {}
      try {
        wmeSDK.Events.stopLayerEventsTracking({ layerName: "house_numbers" });
      } catch (e) {}
      
      // Stop data model tracking
      try {
        wmeSDK.Events.stopDataModelEventsTracking({ dataModelName: "segmentHouseNumbers" });
      } catch (e) {}
      try {
        wmeSDK.Events.stopDataModelEventsTracking({ dataModelName: "streets" });
      } catch (e) {}
      try {
        wmeSDK.Events.stopDataModelEventsTracking({ dataModelName: "venues" });
      } catch (e) {}

      try {
        await wmeSDK.LayerSwitcher.removeLayerCheckbox({ name: LAYER_NAME });
      } catch (e) {}
    }
    
    // Clear Repository cache
    await Repository.clearAll();
    
    // Save and deactivate shortcuts
    await Shortcut.deactivate();
  }
};

// Cache for remembered street name pairs with expiration
let streetNameCache = {};

// Helper function to create cache key from street names
const createCacheKey = (originalStreet, targetStreet) => {
  return `${originalStreet}|||${targetStreet}`;
};

// Helper function to check if a street pair is in cache and not expired
const isCachedStreetPair = (originalStreet, targetStreet) => {
  const key = createCacheKey(originalStreet, targetStreet);
  if (streetNameCache[key]) {
    const cacheEntry = streetNameCache[key];
    if (Date.now() < cacheEntry.expiresAt) {
      return true; // Cache is still valid
    } else {
      delete streetNameCache[key]; // Remove expired cache entry
      return false;
    }
  }
  return false;
};

// Helper function to add a street pair to cache
const addToCacheStreetPair = (originalStreet, targetStreet, durationMinutes) => {
  const key = createCacheKey(originalStreet, targetStreet);
  const expiresAt = Date.now() + (durationMinutes * 60 * 1000);
  streetNameCache[key] = { expiresAt: expiresAt };
  log(`Cached street pair: "${originalStreet}" -> "${targetStreet}" for ${durationMinutes} minutes`);
};

(unsafeWindow || window).SDK_INITIALIZED.then(async () => {
  wmeSDK = getWmeSdk({ scriptId: "quick-hn-importer-for-np", scriptName: "Quick HN Importer for NP", mode: "async" });
  let loadResult = { loaded: false, count: 0 };
  let urlLoadResult = { loaded: false, count: 0 };
  
  try {
    await initDatabase();
    loadResult = await loadUploadedFeatures();
    
    // Check if URL source was previously enabled
    const urlSourceEnabled = localStorage.getItem('qhni-enable-url-source') === 'true';
    if (urlSourceEnabled) {
      urlLoadResult = await loadURLFeatures();
    }
  } catch (error) {
    log('Error initializing database: ' + error);
  }
  
  const onWmeReady = async () => {
    await init();
    // If features were loaded, trigger layer update after init completes
    const totalCount = loadResult.count + urlLoadResult.count;
    if (totalCount > 0) {
      log(`Triggering layer update for ${totalCount} restored features (file: ${loadResult.count}, url: ${urlLoadResult.count})`);
      setTimeout(async () => {
        const [zoomLevel, houseNumbersVisible] = await Promise.all([
          wmeSDK.Map.getZoomLevel(),
          wmeSDK.Map.isLayerVisible({ layerName: "house_numbers" })
        ]);
        
        let message = '';
        if (loadResult.count > 0 && urlLoadResult.count > 0) {
          message = `Loaded ${loadResult.count} features from ${loadResult.filename} and ${urlLoadResult.count} Metric House features`;
        } else if (loadResult.count > 0) {
          message = `Loaded ${loadResult.count} features from ${loadResult.filename}`;
        } else if (urlLoadResult.count > 0) {
          message = `Loaded ${urlLoadResult.count} Metric House features`;
        }
        
        // Check if WazeToastr is available
        if (typeof WazeToastr !== 'undefined' && WazeToastr.Alerts) {
          if (zoomLevel < 19 || !houseNumbersVisible) {
            WazeToastr.Alerts.warning('Data Restored', 
              `${message}. Zoom to level 19+ and enable House Numbers layer to view.`);
          } else {
            WazeToastr.Alerts.success('Data Restored', message);
          }
        } else {
          log(`Data Restored: ${message}`);
        }
        await updateLayer();
      }, 1500);
    }
  };

  if (await wmeSDK.State.isReady()) {
    await onWmeReady();
  } else {
    wmeSDK.Events.once({ eventName: "wme-ready" }).then(onWmeReady);
  }
});

let selectedStreetNames = [];
let autocompleteFeatures = [];
let streetNumbers = new Map();
let rppNumbers = new Map(); // Existing RPP (isResidential === true) house numbers by normalized street name
let streetNames = new Set();
let hnLayerOffset = { x: 0, y: 0 }; // Offset in meters (x=east/west, y=north/south)
let selectedNepaliAttribute = null; // Stores the selected Nepali attribute for display

let layerEnabled = localStorage.getItem('qhni-layer-enabled') !== 'false';
const getAddMode = () => {
  const mode = localStorage.getItem('qhni-add-mode');
  return (mode === 'rpp' || mode === 'auto') ? mode : 'hn';
};
const detectFeatureAddType = (number) => (String(number || '').trim().includes('/') ? 'rpp' : 'hn');
const shouldAddAsRpp = (feature) => {
  const mode = getAddMode();
  return mode === 'rpp' || (mode === 'auto' && detectFeatureAddType(feature?.properties?.number) === 'rpp');
};
const isRppDuplicateCheckEnabled = () => localStorage.getItem('qhni-enable-rpp-dedup') !== 'false';
const isHideAddedRppEnabled = () => localStorage.getItem('qhni-hide-added-rpp') === 'true';
const getRppAutoLockRank = () => {
  const val = localStorage.getItem('qhni-rpp-lock-rank');
  if (val === null || val === '') return null;
  const parsed = parseInt(val, 10);
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 5 ? parsed : null;
};

function isFeatureHiddenByRppSetting(feature) {
  return isHideAddedRppEnabled() && isRppDuplicateCheckEnabled() && hasNumberInMap(rppNumbers, feature);
}

async function applyClickThroughToAddedFeatures(features) {
  if (!wmeSDK || !features || features.length === 0) return;
  const addedFeatures = features.filter(f => isHouseNumberAlreadyAdded(f));
  if (addedFeatures.length === 0) return;
  await Promise.all(addedFeatures.map(async (f) => {
    try {
      const el = await wmeSDK.Map.getFeatureDomElement({ layerName: LAYER_NAME, featureId: f.id });
      if (el) {
        el.style.pointerEvents = 'none';
        if (el.id) {
          const labelEl = document.getElementById(`${el.id}_label`);
          if (labelEl) {
            labelEl.style.pointerEvents = 'none';
          }
        }
      }
    } catch (e) {}
  }));
}

async function createRppForFeature(segment, feature, selectVenue = true) {
  const venueId = String(await wmeSDK.DataModel.Venues.addVenue({
    category: 'RESIDENTIAL',
    geometry: feature.geometry
  }));
  const createdVenue = await wmeSDK.DataModel.Venues.getById({ venueId });
  if (createdVenue && !createdVenue.isResidential) {
    await wmeSDK.DataModel.Venues.updateVenueIsResidential({
      venueId,
      isResidential: true
    });
  }
  await wmeSDK.DataModel.Venues.updateAddress({
    venueId,
    addressData: {
      streetId: segment.primaryStreetId,
      houseNumber: String(feature.properties.number)
    }
  });
  // Snap entry/navigation point to the nearest point across ALL segments (including non-drivable)
  try {
    const navPoint = await findNearestNavPoint(feature.geometry, segment);
    if (navPoint) {
      await wmeSDK.DataModel.Venues.replaceNavigationPoints({
        venueId,
        navigationPoints: [{
          point: navPoint,
          isEntry: true,
          isExit: true,
          isPrimary: true,
          name: ''
        }]
      });
    }
  } catch (navErr) {
    log('Could not snap RPP navigation point: ' + navErr);
  }
  const autoLockRank = getRppAutoLockRank();
  if (autoLockRank !== null) {
    const userInfo = await wmeSDK.State.getUserInfo();
    const maxRank = typeof userInfo?.rank === 'number' ? userInfo.rank : autoLockRank;
    const targetRank = Math.min(autoLockRank, maxRank);
    await wmeSDK.DataModel.Venues.updateVenue({
      venueId,
      lockRank: targetRank
    });
  }
  if (selectVenue) {
    await wmeSDK.Editing.setSelection({
      selection: {
        ids: [ venueId ],
        objectType: "venue"
      }
    });
  }
  // Record in rppNumbers immediately for instant visual feedback
  const streetObj = segment.primaryStreetId
    ? await wmeSDK.DataModel.Streets.getById({ streetId: segment.primaryStreetId })
    : null;
  const streetKey = streetObj?.name
    ? normalizeNepalStreetName(streetObj.name).toLowerCase()
    : (feature.properties.street ? normalizeNepalStreetName(feature.properties.street).toLowerCase() : '');
  if (!rppNumbers.has(streetKey)) {
    rppNumbers.set(streetKey, new Set());
  }
  rppNumbers.get(streetKey).add(simplifyNumber(feature.properties.number));
  return venueId;
}

async function findNearestNavPoint(pointGeometry, fallbackSegment) {
  try {
    const allSegments = await wmeSDK.DataModel.Segments.getAll();
    let bestPoint = null;
    let bestDist = Infinity;
    for (const seg of allSegments) {
      if (!seg?.geometry) continue;
      try {
        const snapped = turf.nearestPointOnLine(seg.geometry, pointGeometry);
        const dist = snapped?.properties?.dist;
        if (snapped?.geometry && typeof dist === 'number' && dist < bestDist) {
          bestDist = dist;
          bestPoint = snapped.geometry;
        }
      } catch (e) {}
    }
    if (bestPoint) {
      return bestPoint;
    }
  } catch (e) {
    log('Error finding nearest navpoint across segments: ' + e);
  }
  if (fallbackSegment?.geometry) {
    try {
      return turf.nearestPointOnLine(fallbackSegment.geometry, pointGeometry)?.geometry || null;
    } catch (e) {}
  }
  return null;
}

async function ensureLayerBelowVenues() {
  if (!wmeSDK) return;
  for (const targetLayer of ['venues', 'places']) {
    try {
      const targetZIndex = await wmeSDK.Map.getLayerZIndex({ layerName: targetLayer });
      if (typeof targetZIndex === 'number') {
        await wmeSDK.Map.setLayerZIndex({ layerName: LAYER_NAME, zIndex: targetZIndex - 1 });
        return;
      }
    } catch (e) {}
  }
}

function updateAddModeUI() {
  const mode = getAddMode();
  const buttons = [
    ['qhni-mode-hn', 'hn'],
    ['qhni-mode-rpp', 'rpp'],
    ['qhni-mode-auto', 'auto']
  ];
  buttons.forEach(([id, value]) => {
    const btn = document.getElementById(id);
    if (btn) {
      btn.classList.toggle('wme-tab-active', mode === value);
      btn.setAttribute('aria-pressed', String(mode === value));
    }
  });
}

function setAddMode(mode, notify = false) {
  const next = (mode === 'rpp' || mode === 'auto') ? mode : 'hn';
  localStorage.setItem('qhni-add-mode', next);
  updateAddModeUI();
  if (notify && typeof WazeToastr !== 'undefined' && WazeToastr.Alerts) {
    const labels = {
      hn: '🔢 HN Mode (House Number)',
      rpp: '🏡 RPP Mode (Residential Point Place)',
      auto: '✨ Auto Mode (HN / RPP by number format)'
    };
    WazeToastr.Alerts.info(scriptName, `Switched to <b>${labels[next]}</b>`, false, false, 2000);
  }
}

function toggleAddMode(notify = true) {
  const order = ['hn', 'rpp', 'auto'];
  const currentIdx = order.indexOf(getAddMode());
  const nextMode = order[(currentIdx + 1) % order.length];
  setAddMode(nextMode, notify);
}

async function updatePlacesLayerNotice() {
  const notice = document.getElementById('qhni-rpp-places-notice');
  if (!notice || !wmeSDK) return;
  if (!isRppDuplicateCheckEnabled()) {
    notice.style.display = 'none';
    return;
  }
  try {
    const placesVisible = await wmeSDK.LayerSwitcher.getWMELayerVisibility({ layerName: 'places' });
    const residentialCheckbox = document.getElementById('layer-switcher-item_residential_places');
    const residentialChecked = residentialCheckbox ? Boolean(residentialCheckbox.checked) : true;
    notice.style.display = (placesVisible && residentialChecked) ? 'none' : 'block';
  } catch (e) {
    notice.style.display = 'none';
  }
}

// Rebuilds rppNumbers strictly from Residential Point Places (isResidential === true)
async function rebuildRppNumbers() {
  rppNumbers.clear();
  if (!isRppDuplicateCheckEnabled() || !wmeSDK) {
    return;
  }
  try {
    const allVenues = await wmeSDK.DataModel.Venues.getAll();
    const rpps = allVenues.filter(venue => venue?.isResidential === true);
    if (rpps.length === 0) {
      return;
    }
    const addresses = await Promise.all(
      rpps.map(venue => wmeSDK.DataModel.Venues.getAddress({ venueId: venue.id }).catch(() => null))
    );
    addresses.forEach(addr => {
      if (!addr?.houseNumber) return;
      const streetKey = addr.street?.name
        ? normalizeNepalStreetName(addr.street.name).toLowerCase()
        : '';
      if (!rppNumbers.has(streetKey)) {
        rppNumbers.set(streetKey, new Set());
      }
      rppNumbers.get(streetKey).add(simplifyNumber(addr.houseNumber));
    });
    if (debug) {
      log(`rebuildRppNumbers: indexed ${rpps.length} RPPs across ${rppNumbers.size} streets`);
    }
  } catch (error) {
    log('rebuildRppNumbers error: ' + error);
  }
}

/*********************************************************************
 * initDatabase
 * 
 * Initializes IndexedDB database for storing uploaded file features.
 * Creates an object store named 'uploadedFeatures' if it doesn't exist.
 * 
 * @returns {Promise} Resolves when database is initialized successfully
 *************************************************************************/
function initDatabase() {
  return new Promise((resolve, reject) => {
    log('[DB] Attempting to open QHNI_Database version 3');
    const request = indexedDB.open('QHNI_Database', 3);
    
    request.onerror = () => {
      log('[DB] ERROR: Failed to open IndexedDB database: ' + request.error);
      reject(request.error);
    };
    
    request.onsuccess = () => {
      db = request.result;
      
      // Validate that required object stores exist
      const hasUploadedFeatures = db.objectStoreNames.contains('uploadedFeatures');
      const hasUrlFeatures = db.objectStoreNames.contains('urlFeatures');
      
      log(`[DB] Database opened successfully (version ${db.version})`);
      log(`[DB] Object stores - uploadedFeatures: ${hasUploadedFeatures}, urlFeatures: ${hasUrlFeatures}`);
      
      if (!hasUploadedFeatures || !hasUrlFeatures) {
        log('[DB] ERROR: Required object stores missing! Attempting to recreate database...');
        db.close();
        
        // Delete and recreate the database
        const deleteRequest = indexedDB.deleteDatabase('QHNI_Database');
        deleteRequest.onsuccess = () => {
          log('[DB] Old database deleted, reinitializing...');
          // Retry initialization
          initDatabase().then(resolve).catch(reject);
        };
        deleteRequest.onerror = () => {
          log('[DB] ERROR: Failed to delete corrupted database');
          reject(new Error('Database validation failed and could not be recreated'));
        };
      } else {
        log('[DB] Database validation successful');
        resolve();
      }
    };
    
    request.onupgradeneeded = (event) => {
      db = event.target.result;
      log(`[DB] Database upgrade needed (old version: ${event.oldVersion}, new version: ${event.newVersion})`);
      
      if (!db.objectStoreNames.contains('uploadedFeatures')) {
        db.createObjectStore('uploadedFeatures', { keyPath: 'id' });
        log('[DB] Created uploadedFeatures object store');
      }
      if (!db.objectStoreNames.contains('urlFeatures')) {
        db.createObjectStore('urlFeatures', { keyPath: 'id' });
        log('[DB] Created urlFeatures object store');
      }
      
      log('[DB] Database upgrade complete');
    };
  });
}

/*********************************************************************
 * loadUploadedFeatures
 * 
 * Loads uploaded file features from IndexedDB.
 * Restores the uploadedFileFeatures array from stored data.
 * 
 * @returns {Promise} Resolves when features are loaded successfully
 *************************************************************************/
async function loadUploadedFeatures() {
  if (!db) {
    log('Database not initialized, skipping feature loading');
    return { loaded: false, count: 0 };
  }
  
  // Validate object store exists
  if (!db.objectStoreNames.contains('uploadedFeatures')) {
    log('[DB] ERROR: uploadedFeatures object store does not exist');
    return { loaded: false, count: 0 };
  }
  
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(['uploadedFeatures'], 'readonly');
    const store = transaction.objectStore('uploadedFeatures');
    const request = store.get('current');
    
    request.onerror = () => {
      log('Error loading uploaded features from IndexedDB: ' + request.error);
      resolve({ loaded: false, count: 0 });
    };
    
    request.onsuccess = () => {
      if (request.result && request.result.features) {
        uploadedFileFeatures = request.result.features;
        const filename = request.result.filename || 'Unknown';
        log(`Restored ${uploadedFileFeatures.length} features from file: ${filename}`);
        resolve({ 
          loaded: true, 
          count: uploadedFileFeatures.length,
          filename: filename 
        });
      } else {
        log('No uploaded features found in IndexedDB');
        resolve({ loaded: false, count: 0 });
      }
    };
  });
}

/*********************************************************************
 * storeUploadedFeatures
 * 
 * Stores uploaded file features to IndexedDB.
 * Saves the uploadedFileFeatures array with metadata.
 * 
 * @param {string} filename - Name of the uploaded file
 * @returns {Promise} Resolves when features are stored successfully
 *************************************************************************/
async function storeUploadedFeatures(filename) {
  if (!db) {
    log('Database not initialized, skipping feature storage');
    return;
  }
  
  // Validate object store exists
  if (!db.objectStoreNames.contains('uploadedFeatures')) {
    log('[DB] ERROR: uploadedFeatures object store does not exist');
    throw new Error('uploadedFeatures object store not found');
  }
  
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(['uploadedFeatures'], 'readwrite');
    const store = transaction.objectStore('uploadedFeatures');
    
    const data = {
      id: 'current',
      features: uploadedFileFeatures,
      filename: filename,
      timestamp: new Date().toISOString(),
      count: uploadedFileFeatures.length
    };
    
    if (debug) {
      log(`Storing ${data.count} features from file: ${filename}`);
    }
    
    const request = store.put(data);
    
    request.onerror = () => {
      log('Error storing uploaded features to IndexedDB: ' + request.error);
      reject(request.error);
    };
    
    request.onsuccess = () => {
      log(`Successfully stored ${uploadedFileFeatures.length} features to IndexedDB (file: ${filename})`);
      resolve();
    };
  });
}

/*********************************************************************
 * clearUploadedFeatures
 * 
 * Removes uploaded file features from IndexedDB.
 * 
 * @returns {Promise} Resolves when features are cleared successfully
 *************************************************************************/
async function clearUploadedFeatures() {
  if (!db) {
    log('Database not initialized, skipping feature clearing');
    return;
  }
  
  // Validate object store exists
  if (!db.objectStoreNames.contains('uploadedFeatures')) {
    log('[DB] WARNING: uploadedFeatures object store does not exist, skipping DB clear');
    return;
  }
  
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(['uploadedFeatures'], 'readwrite');
    const store = transaction.objectStore('uploadedFeatures');
    const request = store.delete('current');
    
    request.onerror = () => {
      log('Error clearing uploaded features from IndexedDB');
      reject(request.error);
    };
    
    request.onsuccess = () => {
      log('Cleared uploaded features from IndexedDB');
      resolve();
    };
  });
}

/*********************************************************************
 * loadURLFeatures
 * 
 * Loads URL-sourced features from IndexedDB.
 * Restores the urlFeatures array from stored data.
 * 
 * @returns {Promise} Resolves with loaded features info
 *************************************************************************/
async function loadURLFeatures() {
  log('[URL] loadURLFeatures() - Starting to load URL features from IndexedDB');
  if (!db) {
    log('[URL] Database not initialized, skipping URL feature loading');
    return { loaded: false, count: 0 };
  }
  
  // Validate object store exists
  if (!db.objectStoreNames.contains('urlFeatures')) {
    log('[URL] ERROR: urlFeatures object store does not exist in database');
    log('[URL] Available stores: ' + Array.from(db.objectStoreNames).join(', '));
    return { loaded: false, count: 0 };
  }
  
  return new Promise((resolve, reject) => {
    log('[URL] Creating IndexedDB transaction for urlFeatures store');
    const transaction = db.transaction(['urlFeatures'], 'readonly');
    const store = transaction.objectStore('urlFeatures');
    const request = store.get('current');
    
    request.onerror = () => {
      log('[URL] ERROR: Failed to load URL features from IndexedDB: ' + request.error);
      resolve({ loaded: false, count: 0 });
    };
    
    request.onsuccess = () => {
      if (request.result && request.result.features) {
        urlFeatures = request.result.features;
        log(`[URL] SUCCESS: Restored ${urlFeatures.length} URL features from IndexedDB`);
        log(`[URL] Timestamp: ${request.result.timestamp || 'N/A'}`);
        resolve({ 
          loaded: true, 
          count: urlFeatures.length
        });
      } else {
        log('[URL] No URL features found in IndexedDB (empty or no data)');
        resolve({ loaded: false, count: 0 });
      }
    };
  });
}

/*********************************************************************
 * storeURLFeatures
 * 
 * Stores URL-sourced features to IndexedDB.
 * Saves the urlFeatures array with metadata.
 * 
 * @returns {Promise} Resolves when features are stored successfully
 *************************************************************************/
async function storeURLFeatures() {
  log('[URL] storeURLFeatures() - Starting to store URL features to IndexedDB');
  if (!db) {
    log('[URL] ERROR: Database not initialized, skipping URL feature storage');
    return;
  }
  
  // Validate object store exists
  if (!db.objectStoreNames.contains('urlFeatures')) {
    log('[URL] ERROR: urlFeatures object store does not exist in database');
    log('[URL] Available stores: ' + Array.from(db.objectStoreNames).join(', '));
    throw new Error('urlFeatures object store not found - database may need reinitialization');
  }
  
  return new Promise((resolve, reject) => {
    log(`[URL] Creating write transaction for ${urlFeatures.length} features`);
    const transaction = db.transaction(['urlFeatures'], 'readwrite');
    const store = transaction.objectStore('urlFeatures');
    
    const data = {
      id: 'current',
      features: urlFeatures,
      timestamp: new Date().toISOString(),
      count: urlFeatures.length
    };
    
    log(`[URL] Preparing to store ${data.count} URL features with timestamp ${data.timestamp}`);
    
    const request = store.put(data);
    
    request.onerror = () => {
      log('[URL] ERROR: Failed to store URL features to IndexedDB: ' + request.error);
      reject(request.error);
    };
    
    request.onsuccess = () => {
      log(`[URL] SUCCESS: Stored ${urlFeatures.length} URL features to IndexedDB`);
      resolve();
    };
  });
}

/*********************************************************************
 * clearURLFeatures
 * 
 * Removes URL features from IndexedDB and memory.
 * 
 * @returns {Promise} Resolves when features are cleared successfully
 *************************************************************************/
async function clearURLFeatures() {
  log('[URL] clearURLFeatures() - Starting to clear URL features');
  log(`[URL] Current URL features count in memory: ${urlFeatures.length}`);
  
  if (!db) {
    log('[URL] ERROR: Database not initialized, skipping URL feature clearing');
    return;
  }
  
  // Validate object store exists
  if (!db.objectStoreNames.contains('urlFeatures')) {
    log('[URL] WARNING: urlFeatures object store does not exist, clearing memory only');
    log('[URL] Available stores: ' + Array.from(db.objectStoreNames).join(', '));
    
    // Still clear memory and Repository even if DB store doesn't exist
    const directory = Repository.getDirectory?.();
    if (directory) {
      const urlFeatureIds = Array.from(directory.keys()).filter(id => 
        id.startsWith('url-') || id.startsWith('np-')
      );
      urlFeatureIds.forEach(id => directory.delete(id));
      log(`[URL] Removed ${urlFeatureIds.length} URL features from Repository directory`);
    }
    
    const previousCount = urlFeatures.length;
    urlFeatures = [];
    log(`[URL] Cleared ${previousCount} URL features from memory array`);
    return;
  }
  
  return new Promise((resolve, reject) => {
    log('[URL] Creating delete transaction for urlFeatures store');
    const transaction = db.transaction(['urlFeatures'], 'readwrite');
    const store = transaction.objectStore('urlFeatures');
    const request = store.delete('current');
    
    request.onerror = () => {
      log('[URL] ERROR: Failed to clear URL features from IndexedDB: ' + request.error);
      reject(request.error);
    };
    
    request.onsuccess = () => {
      log('[URL] SUCCESS: Cleared URL features from IndexedDB');
      
      // Remove URL features from Repository directory
      // URL features have IDs that start with 'url-' or 'np-'
      const directory = Repository.getDirectory?.();
      if (directory) {
        log(`[URL] Checking Repository directory for URL features (total items: ${directory.size})`);
        const urlFeatureIds = Array.from(directory.keys()).filter(id => 
          id.startsWith('url-') || id.startsWith('np-')
        );
        log(`[URL] Found ${urlFeatureIds.length} URL features in Repository directory to remove`);
        urlFeatureIds.forEach(id => directory.delete(id));
        log(`[URL] SUCCESS: Removed ${urlFeatureIds.length} URL features from Repository directory`);
        log(`[URL] Repository directory size after cleanup: ${directory.size}`);
      } else {
        log('[URL] WARNING: Repository.getDirectory() not available');
      }
      
      const previousCount = urlFeatures.length;
      urlFeatures = [];
      log(`[URL] Cleared ${previousCount} URL features from memory array`);
      resolve();
    };
  });
}

/*********************************************************************
 * fetchMetricHouseData
 * 
 * Fetches house number data from the Metric House LMC API.
 * Loads data for all 29 wards and processes the features.
 * First checks if the current map view is within Lalitpur Municipality boundary.
 * 
 * @returns {Promise} Resolves with the loaded features
 *************************************************************************/
async function fetchMetricHouseData() {
  log('[URL] fetchMetricHouseData() - Starting to fetch Metric House data from LMC API');
  
  // Lalitpur Municipality boundary polygon
  let laliturBoundary = turf.polygon([[
    [85.29377337876386, 27.603309874523035],
    [85.28907174008309, 27.610757759711703],
    [85.28112722544194, 27.644637619503936],
    [85.2911097667452, 27.673688570775262],
    [85.301321831427, 27.692360556657775],
    [85.30740589291473, 27.694362605619077],
    [85.32757155676471, 27.68690327105091],
    [85.34449915180973, 27.672768378131995],
    [85.35597653295329, 27.63372772622652],
    [85.33227244070862, 27.616131609219202],
    [85.29377337876386, 27.603309874523035]
  ]]);
  
  // Get current map center and check if it's within Lalitpur boundary
  const mapCenter = await wmeSDK.Map.getMapCenter();
  log(`[URL] Current map center: lon=${mapCenter.lon}, lat=${mapCenter.lat}`);
  
  // Create a point from the current map center
  const centerPoint = turf.point([mapCenter.lon, mapCenter.lat]);
  
  // Check if current map center is outside Lalitpur boundary
  if (!turf.booleanPointInPolygon(centerPoint, laliturBoundary)) {
    log('[URL] Current map center is outside Lalitpur Municipality boundary, skipping data fetch');
    WazeToastr.Alerts.info('Location Notice', 'Metric House data is only available within Lalitpur Municipality. Please navigate to Lalitpur to load data.');
    return [];
  }
  
  log('[URL] Map view intersects with Lalitpur boundary, proceeding with data fetch');
  toggleParsingMessage(true);
  
  let wardNumbers = Array.from({ length: 29 }, (_, index) => index + 1);
  log(`[URL] Preparing to fetch data for ${wardNumbers.length} wards`);
  let allFeatures = [];
  
  try {
    const startTime = Date.now();
    const results = await Promise.allSettled(wardNumbers.map((wardNo) => {
      log(`[URL] Fetching data for Ward ${wardNo}`);
      return httpRequest({
        url: `https://geonep.com.np/LMC/ajax/x_building.php?ward_no=${wardNo}`
      }, (response) => {
        let features = [];
        const totalFeatures = response.response.features?.length || 0;
        log(`[URL] Ward ${wardNo}: Received ${totalFeatures} raw features from API`);
        
        response.response.features?.forEach((feature) => {
          let props = feature.properties || {};
          let number = props.metric_num;
          let street = props.rd_naeng;
          if (!number || !street) {
            return;
          }
          
          let center = turf.center(feature);
          // Nepal road name mapping: Marg -> Marga, Street -> St, normalize whitespace
          let normalizedStreet = normalizeNepalStreetName(street);
          features.push({
            type: "Feature",
            id: `url-np-${props.gid}`,
            geometry: center.geometry,
            properties: {
              street: normalizedStreet,
              streetOriginal: street, // Store original name for tooltip display
              number: number,
              municipality: props.tole_ne_en || `Ward ${wardNo}`,
              rd_nanep: props.rd_nanep || '', // Store Nepali text for hover display
              type: 'active'
            }
          });
        });
        log(`[URL] Ward ${wardNo}: Processed ${features.length} valid features`);
        return features;
      });
    }));
    
    // Filter successful requests and collect features
    let successCount = 0;
    let failureCount = 0;
    results.forEach((result, index) => {
      if (result.status === 'fulfilled' && result.value) {
        successCount++;
        allFeatures = allFeatures.concat(result.value);
        log(`[URL] Ward ${index + 1}: SUCCESS - Added ${result.value.length} features`);
      } else if (result.status === 'rejected') {
        failureCount++;
        log(`[URL] Ward ${index + 1}: FAILED - ${result.reason}`);
      }
    });
    
    const elapsedTime = ((Date.now() - startTime) / 1000).toFixed(2);
    log(`[URL] Fetch complete: ${successCount} wards succeeded, ${failureCount} wards failed`);
    log(`[URL] Total features collected: ${allFeatures.length} in ${elapsedTime}s`);
    
    toggleParsingMessage(false);
    return allFeatures;
  } catch (error) {
    log(`[URL] ERROR: Exception in fetchMetricHouseData: ${error}`);
    toggleParsingMessage(false);
    throw error;
  }
}

function injectQhniStyles() {
  if (document.getElementById('wme-qhni-styles')) return;
  const style = document.createElement('style');
  style.id = 'wme-qhni-styles';
  style.textContent = `
    .wme-script-panel.wme-qhni-panel,
    .wme-qhni-dialog,
    .wme-qhni-modal {
      box-sizing: border-box;
      font-family: inherit;
      font-size: 11px;
      line-height: 1.45;
      color: var(--content_default, #333333);
    }
    .wme-script-panel.wme-qhni-panel *,
    .wme-script-panel.wme-qhni-panel *::before,
    .wme-script-panel.wme-qhni-panel *::after,
    .wme-qhni-dialog *,
    .wme-qhni-modal * {
      box-sizing: border-box;
    }
    .wme-qhni-panel {
      padding: 4px;
    }

    /* House crimson script heading */
    .wme-qhni-panel .wme-header,
    .wme-qhni-dialog .wme-header,
    .wme-qhni-modal .wme-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding: 7px 9px;
      margin-bottom: 8px;
      border-radius: 6px;
      background: linear-gradient(135deg, #DC143C 0%, #7d0b22 100%);
      color: #fff;
    }
    .wme-qhni-panel .wme-header-title,
    .wme-qhni-dialog .wme-header-title,
    .wme-qhni-modal .wme-header-title {
      flex: 1 1 auto;
      min-width: 0;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: .3px;
      color: #fff;
      text-decoration: none;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .wme-qhni-panel .wme-header-title:hover { text-decoration: underline; }
    .wme-qhni-panel .wme-header-version {
      flex: none;
      font-size: 9px;
      font-weight: 500;
      color: rgba(255, 255, 255, .9);
    }
    .wme-qhni-dialog .wme-header-btn,
    .wme-qhni-modal .wme-header-btn {
      width: 22px;
      height: 22px;
      padding: 0;
      border: none;
      border-radius: 4px;
      background: rgba(255, 255, 255, .15);
      color: #fff;
      font-size: 12px;
      line-height: 1;
      cursor: pointer;
    }
    .wme-qhni-dialog .wme-header-btn:hover,
    .wme-qhni-modal .wme-header-btn:hover {
      background: rgba(255, 255, 255, .28);
    }

    /* Cards & cyan accent bar */
    .wme-qhni-panel .wme-card {
      padding: 6px 8px;
      margin-bottom: 8px;
      border: 1px solid var(--hairline, #dadce0);
      border-radius: 6px;
      background: var(--background_default, #ffffff);
    }
    .wme-qhni-panel .wme-card-header {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 4px 6px;
      margin-bottom: 6px;
      border-radius: 4px;
      background: var(--surface_default, #f8f9fa);
      border-left: 3px solid #29B6F6;
      user-select: none;
    }
    .wme-qhni-panel .wme-card-collapsible > .wme-card-header {
      cursor: pointer;
    }
    .wme-qhni-panel .wme-card-collapsible > .wme-card-header:hover .wme-card-title {
      text-decoration: underline;
    }
    .wme-qhni-panel .wme-card-header:focus-visible {
      outline: 2px solid var(--primary, #0073e6);
      outline-offset: 2px;
    }
    .wme-qhni-panel .wme-card-title {
      flex: 1 1 auto;
      min-width: 0;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: .5px;
      text-transform: uppercase;
      color: var(--content_p1, #202124);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .wme-qhni-panel .wme-caret {
      flex: none;
      width: 10px;
      text-align: center;
      font-size: 10px;
      line-height: 1;
      color: #29B6F6;
    }
    .wme-qhni-panel .wme-card-collapsed > .wme-card-header { margin-bottom: 0; }
    .wme-qhni-panel .wme-card-collapsed > .wme-card-body { display: none; }

    /* Hints & grouped info boxes */
    .wme-qhni-panel .wme-qhni-hint {
      font-size: 10px;
      color: var(--content_p2, #5f6368);
      margin: 0 0 8px;
      line-height: 1.4;
    }
    .wme-qhni-panel .wme-qhni-formats {
      font-size: 10px;
      color: var(--content_p2, #5f6368);
      padding: 5px 7px;
      margin-bottom: 8px;
      border-radius: 4px;
      background: var(--surface_default, #f8f9fa);
      border: 1px solid var(--hairline, #dadce0);
    }

    /* Buttons */
    .wme-qhni-panel button.wme-btn,
    .wme-qhni-dialog button.wme-btn,
    .wme-qhni-modal button.wme-btn {
      display: block;
      width: 100%;
      padding: 7px 10px;
      margin: 0 0 6px;
      border: none;
      border-radius: 6px;
      font-family: inherit;
      font-size: 11px;
      font-weight: 600;
      line-height: 1.2;
      text-align: center;
      color: var(--on_primary, #ffffff);
      cursor: pointer;
      transition: background-color .15s, opacity .15s;
    }
    .wme-qhni-panel button.wme-btn:last-child,
    .wme-qhni-dialog button.wme-btn:last-child,
    .wme-qhni-modal button.wme-btn:last-child { margin-bottom: 0; }
    .wme-qhni-panel button.wme-btn-primary,
    .wme-qhni-modal button.wme-btn-primary {
      background: var(--primary, #0073e6);
    }
    .wme-qhni-panel button.wme-btn-primary:hover:not(:disabled),
    .wme-qhni-modal button.wme-btn-primary:hover:not(:disabled) {
      background: var(--primary_variant, #0052a3);
    }
    .wme-qhni-panel button.wme-btn-success,
    .wme-qhni-modal button.wme-btn-success {
      background: #689F38;
      color: #fff;
    }
    .wme-qhni-panel button.wme-btn-success:hover:not(:disabled),
    .wme-qhni-modal button.wme-btn-success:hover:not(:disabled) {
      background: #558B2F;
    }
    .wme-qhni-panel button.wme-btn-danger,
    .wme-qhni-dialog button.wme-btn-danger,
    .wme-qhni-modal button.wme-btn-danger {
      background: #E57373;
      color: #fff;
    }
    .wme-qhni-panel button.wme-btn-danger:hover:not(:disabled),
    .wme-qhni-dialog button.wme-btn-danger:hover:not(:disabled),
    .wme-qhni-modal button.wme-btn-danger:hover:not(:disabled) {
      background: #D32F2F;
    }
    .wme-qhni-panel button.wme-btn-secondary {
      background: var(--surface_variant, #f0f1f3);
      color: var(--content_p1, #202124);
      border: 1px solid var(--hairline, #dadce0);
    }
    .wme-qhni-panel button.wme-btn-secondary:hover:not(:disabled) {
      background: var(--surface_default, #f8f9fa);
    }

    /* Mode segmented toggle (wme-ui tab pill style) */
    .wme-qhni-panel .wme-tabs {
      display: flex;
      gap: 4px;
      margin: 0 0 6px;
      padding: 3px;
      border: 1px solid var(--hairline, #dadce0);
      border-radius: 8px;
      background: var(--surface_default, #f8f9fa);
    }
    .wme-qhni-panel .wme-tabs > button.wme-tab {
      flex: 1 1 0;
      min-width: 0;
      box-sizing: border-box;
      padding: 6px 4px;
      border: none;
      border-radius: 6px;
      background: transparent;
      color: var(--content_p1, #202124);
      font-family: inherit;
      font-size: 10.5px;
      font-weight: 700;
      line-height: 1.2;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      cursor: pointer;
      appearance: none;
      -webkit-appearance: none;
      transition: background-color .15s, color .15s;
    }
    .wme-qhni-panel .wme-tabs > button.wme-tab:hover {
      background: var(--surface_variant, #f0f1f3);
    }
    .wme-qhni-panel .wme-tabs > button.wme-tab.wme-tab-active {
      background: var(--primary, #0073e6);
      color: var(--on_primary, #ffffff);
    }

    /* Inline select row in sidebar */
    .wme-qhni-panel .wme-qhni-select-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin: 6px 0 4px;
      padding: 2px 4px;
    }
    .wme-qhni-panel .wme-qhni-select-label {
      font-size: 11px;
      color: var(--content_p1, #202124);
      margin: 0;
    }
    .wme-qhni-panel select.wme-qhni-select {
      width: auto;
      min-width: 96px;
      padding: 3px 6px;
      border-radius: 4px;
      border: 1px solid var(--hairline, #dadce0);
      background: var(--surface_default, #f8f9fa);
      color: var(--content_p1, #202124);
      font-family: inherit;
      font-size: 11px;
      cursor: pointer;
    }

    /* Native checkbox row (compound selector beats WME global input styles) */
    .wme-qhni-panel .wme-layer-row {
      display: flex;
      align-items: center;
      gap: 8px;
      min-height: 22px;
      margin: 0 0 4px;
      padding: 3px 4px;
      border-radius: 4px;
    }
    .wme-qhni-panel .wme-layer-row:hover {
      background: var(--surface_default, #f8f9fa);
    }
    .wme-qhni-panel .wme-layer-row > input.wme-checkbox {
      flex: 0 0 auto;
      box-sizing: border-box;
      width: 14px !important;
      height: 14px !important;
      min-width: 14px;
      margin: 0 !important;
      padding: 0 !important;
      cursor: pointer;
      accent-color: var(--primary, #0073e6);
    }
    .wme-qhni-panel .wme-layer-label {
      flex: 1 1 auto;
      min-width: 0;
      margin: 0;
      font-size: 11px;
      line-height: 1.3;
      color: var(--content_p1, #202124);
      cursor: pointer;
      user-select: none;
    }

    /* Status box */
    .wme-qhni-panel .wme-qhni-status {
      font-size: 11px;
      padding: 7px 9px;
      margin-bottom: 8px;
      border-radius: 4px;
      background: var(--surface_default, #f8f9fa);
      border: 1px solid var(--hairline, #dadce0);
      border-left: 3px solid #29B6F6;
      color: var(--content_p2, #5f6368);
      word-break: break-word;
    }
    .wme-qhni-panel .wme-qhni-status.is-ok {
      border-left-color: #689F38;
      color: var(--content_p1, #202124);
    }
    .wme-qhni-panel .wme-qhni-status.is-warn {
      border-left-color: #b26a00;
      color: #b26a00;
    }
    .wme-qhni-panel .wme-qhni-status.is-err {
      border-left-color: #D32F2F;
      color: #D32F2F;
    }

    /* Notes list */
    .wme-qhni-panel .wme-qhni-notes {
      font-size: 10.5px;
      color: var(--content_default, #333333);
      line-height: 1.5;
    }
    .wme-qhni-panel .wme-qhni-rules {
      padding: 5px 7px;
      margin: 4px 0 8px;
      border-radius: 4px;
      background: var(--surface_default, #f8f9fa);
      border-left: 3px solid #29B6F6;
      color: var(--content_p1, #202124);
    }

    /* Offset dialog */
    .wme-qhni-dialog {
      position: fixed;
      top: 15%;
      left: 50%;
      transform: translateX(-50%);
      z-index: 9999;
      min-width: 240px;
      border-radius: 8px;
      background: var(--background_default, #ffffff);
      border: 1px solid var(--hairline, #dadce0);
      box-shadow: 0 6px 20px rgba(0, 0, 0, .35);
      overflow: hidden;
    }
    .wme-qhni-dialog .wme-header {
      margin-bottom: 0;
      border-radius: 0;
      cursor: move;
    }
    .wme-qhni-dialog-body {
      padding: 12px;
      background: var(--background_default, #ffffff);
    }
    .wme-qhni-radio-row {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 14px;
      margin-bottom: 10px;
    }
    .wme-qhni-radio-opt {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-size: 11px;
      font-weight: 600;
      color: var(--content_p1, #202124);
      cursor: pointer;
    }
    .wme-qhni-radio-opt > input[type="radio"] {
      width: 14px !important;
      height: 14px !important;
      margin: 0 !important;
      padding: 0 !important;
      cursor: pointer;
      accent-color: var(--primary, #0073e6);
    }
    .wme-qhni-dpad {
      width: 100%;
      max-width: 120px;
      margin: 8px auto 10px;
      border-collapse: collapse;
    }
    .wme-qhni-dpad td {
      text-align: center;
      height: 34px;
      padding: 2px;
    }
    .wme-qhni-dpad button.wme-qhni-dir-btn {
      width: 32px;
      height: 32px;
      padding: 0;
      border-radius: 6px;
      border: 1px solid var(--hairline, #dadce0);
      background: var(--surface_default, #f8f9fa);
      color: var(--content_p1, #202124);
      font-size: 16px;
      cursor: pointer;
      transition: background-color .15s, border-color .15s;
    }
    .wme-qhni-dpad button.wme-qhni-dir-btn:hover {
      background: var(--surface_variant, #f0f1f3);
      border-color: var(--primary, #0073e6);
    }
    .wme-qhni-offset-readout {
      font-size: 11px;
      font-weight: 600;
      text-align: center;
      padding: 7px 8px;
      margin: 8px 0 10px;
      border-radius: 4px;
      background: var(--surface_default, #f8f9fa);
      border: 1px solid var(--hairline, #dadce0);
      border-left: 3px solid #29B6F6;
      color: var(--content_p1, #202124);
    }

    /* Attribute import modal */
    .wme-qhni-overlay {
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, .55);
      z-index: 9999;
    }
    .wme-qhni-modal {
      position: fixed;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      z-index: 10000;
      width: min(560px, 92vw);
      max-height: 82vh;
      display: flex;
      flex-direction: column;
      border-radius: 8px;
      background: var(--background_default, #ffffff);
      border: 1px solid var(--hairline, #dadce0);
      box-shadow: 0 8px 28px rgba(0, 0, 0, .4);
      overflow: hidden;
    }
    .wme-qhni-modal .wme-header {
      margin-bottom: 0;
      border-radius: 0;
    }
    .wme-qhni-modal-body {
      padding: 14px;
      overflow-y: auto;
    }
    .wme-qhni-sample-box {
      margin: 10px 0 12px;
      padding: 8px;
      max-height: 220px;
      overflow-y: auto;
      border-radius: 6px;
      border: 1px solid var(--hairline, #dadce0);
      background: var(--surface_default, #f8f9fa);
    }
    .wme-qhni-sample-item {
      margin-bottom: 8px;
      padding: 6px 8px;
      border-radius: 4px;
      background: var(--background_default, #ffffff);
      border: 1px solid var(--hairline, #dadce0);
      border-left: 3px solid #29B6F6;
      font-size: 11px;
    }
    .wme-qhni-sample-item:last-child { margin-bottom: 0; }
    .wme-qhni-sample-title {
      font-weight: 700;
      margin-bottom: 4px;
      color: var(--primary, #0073e6);
    }
    .wme-qhni-sample-prop {
      margin-left: 8px;
      padding: 1px 0;
      font-family: monospace;
      color: var(--content_default, #333333);
    }
    .wme-qhni-sample-key {
      font-weight: 700;
      color: var(--content_p1, #202124);
    }
    .wme-qhni-field-label {
      display: block;
      margin-top: 10px;
      font-size: 11px;
      font-weight: 600;
      color: var(--content_p1, #202124);
    }
    .wme-qhni-modal select.wme-qhni-select {
      width: 100%;
      padding: 6px 8px;
      margin-top: 4px;
      border-radius: 4px;
      border: 1px solid var(--hairline, #dadce0);
      background: var(--surface_default, #f8f9fa);
      color: var(--content_p1, #202124);
      font-family: inherit;
      font-size: 11px;
    }
    .wme-qhni-modal-actions {
      display: flex;
      gap: 8px;
      margin-top: 16px;
    }
    .wme-qhni-modal-actions button.wme-btn {
      flex: 1;
      margin-bottom: 0;
    }
  `;
  document.head.appendChild(style);
}

/*********************************************************************
 * toggleParsingMessage
 * 
 * Shows or hides a parsing/loading message overlay.
 * Similar to WME GeoFile implementation.
 * 
 * @param {boolean} show - Whether to show or hide the message
 *************************************************************************/
function toggleParsingMessage(show) {
  const existingMessage = document.getElementById('QHNIParsingMessage');
  
  if (show) {
    if (!existingMessage) {
      const parsingMessage = document.createElement('div');
      parsingMessage.id = 'QHNIParsingMessage';
      parsingMessage.style.cssText = 'position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%); padding: 14px 28px; background: var(--always_dark_surface_default, #202124); border-radius: 10px; box-shadow: 0 4px 20px rgba(0, 0, 0, 0.35); font-family: inherit; font-size: 13px; text-align: center; z-index: 2000; color: #ffffff; border: 2px solid #29B6F6;';
      parsingMessage.innerHTML = '<i class="fa fa-pulse fa-spinner"></i> Loading Metric House data from LMC, please wait...';
      document.body.appendChild(parsingMessage);
    }
  } else {
    if (existingMessage) {
      existingMessage.remove();
    }
  }
}

// File format support variables
let projectionMap = {};
let uploadedFileFeatures = [];
let urlFeatures = [];

// Setup coordinate reference systems and projections
function setupProjectionsAndTransforms() {
  const projDefs = {
    'EPSG:4326': {
      definition: '+title=WGS 84 (long/lat) +proj=longlat +ellps=WGS84 +datum=WGS84 +units=degrees',
    },
    'EPSG:3857': {
      definition: '+title=WGS 84 / Pseudo-Mercator +proj=merc +a=6378137 +b=6378137 +lat_ts=0.0 +lon_0=0.0 +x_0=0.0 +y_0=0 +k=1.0 +units=m +nadgrids=@null +no_defs',
    },
    'EPSG:4269': {
      definition: '+title=NAD83 (long/lat) +proj=longlat +a=6378137.0 +b=6356752.31414036 +ellps=GRS80 +datum=NAD83 +units=degrees',
    },
  };

  // Add WGS 84 UTM Zones
  for (let zone = 1; zone <= 60; zone++) {
    projDefs[`EPSG:326${zone.toString().padStart(2, '0')}`] = {
      definition: `+title=WGS 84 / UTM zone ${zone}N +proj=utm +zone=${zone} +datum=WGS84 +units=m +no_defs +type=crs`,
    };
    projDefs[`EPSG:327${zone.toString().padStart(2, '0')}`] = {
      definition: `+title=WGS 84 / UTM zone ${zone}S +proj=utm +zone=${zone} +south +datum=WGS84 +units=m +no_defs +type=crs`,
    };
  }

  // Register projections
  for (const [epsg, { definition }] of Object.entries(projDefs)) {
    proj4.defs(epsg, definition);
  }

  // Build projection map for common CRS identifiers
  projectionMap = {
    CRS84: 'EPSG:4326',
    'urn:ogc:def:crs:OGC:1.3:CRS84': 'EPSG:4326',
    WGS84: 'EPSG:4326',
    'WGS 84': 'EPSG:4326',
    'WGS_84': 'EPSG:4326',
    'CRS:84': 'EPSG:4326',
    NAD83: 'EPSG:4269',
    'NAD 83': 'EPSG:4269',
  };

  const identifierTemplates = [
    'EPSG:{{code}}',
    'urn:ogc:def:crs:EPSG:{{code}}',
    'CRS:{{code}}',
  ];

  const epsgCodes = Object.keys(projDefs).map((key) => key.split(':')[1]);
  epsgCodes.forEach((code) => {
    identifierTemplates.forEach((template) => {
      projectionMap[template.replace('{{code}}', code)] = `EPSG:${code}`;
    });
  });
}

// Convert coordinates from source CRS to target CRS
// Strip Z coordinates from coordinate arrays
function stripZ(coords) {
  if (Array.isArray(coords[0])) {
    return coords.map(stripZ);
  }
  return coords.slice(0, 2);
}

// Strip Z coordinates from all geometries in a GeoJSON object
function stripZFromGeoJSON(geoJSON) {
  if (!geoJSON) return geoJSON;

  function stripGeometry(geometry) {
    if (!geometry || !geometry.coordinates) return geometry;
    
    return {
      ...geometry,
      coordinates: stripZ(geometry.coordinates)
    };
  }

  if (geoJSON.type === 'FeatureCollection') {
    return {
      ...geoJSON,
      features: geoJSON.features.map(feature => ({
        ...feature,
        geometry: stripGeometry(feature.geometry)
      }))
    };
  } else if (geoJSON.type === 'Feature') {
    return {
      ...geoJSON,
      geometry: stripGeometry(geoJSON.geometry)
    };
  } else if (geoJSON.coordinates) {
    // Handle bare geometry
    return stripGeometry(geoJSON);
  }

  return geoJSON;
}

/*********************************************************************
 * applyHNLayerOffset
 * 
 * Applies the stored offset (x, y in meters) to each feature.
 * Uses turf.transformTranslate to shift Point geometries.
 * 
 * @param {Array} features - Array of GeoJSON features
 * @returns {Array} Features with offset applied
 *************************************************************************/
function applyHNLayerOffset(features) {
  if (!features || features.length === 0) return features;
  if (!hnLayerOffset.x && !hnLayerOffset.y) return features;
  
  let shifted = features.map(feature => {
    try {
      if (feature.geometry && feature.geometry.type === 'Point') {
        let f = feature;
        // Apply X offset (east/west): bearing 90=east, 270=west
        if (hnLayerOffset.x !== 0) {
          const xBearing = hnLayerOffset.x > 0 ? 90 : 270;
          f = turf.transformTranslate(f, Math.abs(hnLayerOffset.x), xBearing, { units: 'meters' });
        }
        // Apply Y offset (north/south): bearing 0=north, 180=south
        if (hnLayerOffset.y !== 0) {
          const yBearing = hnLayerOffset.y > 0 ? 0 : 180;
          f = turf.transformTranslate(f, Math.abs(hnLayerOffset.y), yBearing, { units: 'meters' });
        }
        return f;
      }
    } catch (e) {
      log('Error applying offset to feature: ' + e);
    }
    return feature;
  });
  
  return shifted;
}

/*********************************************************************
 * showHNLayerOffsetDialog
 * 
 * Displays a modal dialog for configuring house number layer offset.
 * Provides directional shift buttons (↑↓←→), radio buttons for 1m/10m,
 * and a reset button. Similar to WME GIS Layers LayerSettingsDialog.
 *************************************************************************/
function showHNLayerOffsetDialog() {
  injectQhniStyles();
  let dialog = document.getElementById('hn-offset-dialog');
  
  if (!dialog) {
    dialog = document.createElement('div');
    dialog.id = 'hn-offset-dialog';
    dialog.className = 'wme-qhni-dialog';
    
    // Header (house crimson)
    const header = document.createElement('div');
    header.className = 'wme-header';
    const headerTitle = document.createElement('span');
    headerTitle.className = 'wme-header-title';
    headerTitle.textContent = 'House Number Layer Offset';
    header.appendChild(headerTitle);
    
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'wme-header-btn';
    closeBtn.textContent = '✕';
    closeBtn.title = 'Close';
    closeBtn.onclick = () => { dialog.style.display = 'none'; };
    header.appendChild(closeBtn);
    dialog.appendChild(header);
    
    // Body
    const body = document.createElement('div');
    body.className = 'wme-qhni-dialog-body';
    
    // Shift amount radio buttons
    const radioDiv = document.createElement('div');
    radioDiv.className = 'wme-qhni-radio-row';
    
    [['1', '1m', true], ['10', '10m', false]].forEach(([val, text, checked]) => {
      const optLabel = document.createElement('label');
      optLabel.className = 'wme-qhni-radio-opt';
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.id = `hn-shift-amt-${val}`;
      radio.name = 'hn-shift-amt';
      radio.value = val;
      radio.checked = checked;
      optLabel.appendChild(radio);
      optLabel.appendChild(document.createTextNode(text));
      radioDiv.appendChild(optLabel);
    });
    
    body.appendChild(radioDiv);

    const shiftLayer = (dx, dy, dirLabel) => {
      const amt = parseFloat(document.querySelector('input[name="hn-shift-amt"]:checked').value);
      hnLayerOffset.x += dx * amt;
      hnLayerOffset.y += dy * amt;
      updateOffsetDisplay();
      refreshHNLayer();
      WazeToastr.Alerts.info(`${scriptName}`, `The layer is shifted by <b>${amt} Metres</b> to the ${dirLabel}`, false, false, 2000);
    };

    const makeDirBtn = (iconClass, title, dx, dy, dirLabel) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'wme-qhni-dir-btn';
      btn.innerHTML = `<i class="fa ${iconClass}"></i>`;
      btn.title = title;
      btn.onclick = () => shiftLayer(dx, dy, dirLabel);
      return btn;
    };
    
    // Directional buttons
    const table = document.createElement('table');
    table.className = 'wme-qhni-dpad';
    
    const row1 = document.createElement('tr');
    row1.appendChild(document.createElement('td'));
    const upCell = document.createElement('td');
    upCell.appendChild(makeDirBtn('fa-angle-up', 'Shift North', 0, 1, 'North'));
    row1.appendChild(upCell);
    row1.appendChild(document.createElement('td'));
    table.appendChild(row1);
    
    const row2 = document.createElement('tr');
    const leftCell = document.createElement('td');
    leftCell.appendChild(makeDirBtn('fa-angle-left', 'Shift West', -1, 0, 'West'));
    row2.appendChild(leftCell);
    row2.appendChild(document.createElement('td'));
    const rightCell = document.createElement('td');
    rightCell.appendChild(makeDirBtn('fa-angle-right', 'Shift East', 1, 0, 'East'));
    row2.appendChild(rightCell);
    table.appendChild(row2);
    
    const row3 = document.createElement('tr');
    row3.appendChild(document.createElement('td'));
    const downCell = document.createElement('td');
    downCell.appendChild(makeDirBtn('fa-angle-down', 'Shift South', 0, -1, 'South'));
    row3.appendChild(downCell);
    row3.appendChild(document.createElement('td'));
    table.appendChild(row3);
    
    body.appendChild(table);
    
    // Offset display
    const offsetDisplay = document.createElement('div');
    offsetDisplay.id = 'hn-offset-display';
    offsetDisplay.className = 'wme-qhni-offset-readout';
    offsetDisplay.textContent = `Current offset: X = 0 m, Y = 0 m`;
    body.appendChild(offsetDisplay);
    
    // Reset button
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'wme-btn wme-btn-danger';
    resetBtn.textContent = 'Reset Offset';
    resetBtn.onclick = () => {
      hnLayerOffset = { x: 0, y: 0 };
      updateOffsetDisplay();
      refreshHNLayer();
      WazeToastr.Alerts.info(`${scriptName}`, 'Layer offset has been reset to <b>0 Metres</b>', false, false, 2000);
    };
    body.appendChild(resetBtn);
    
    dialog.appendChild(body);
    document.body.appendChild(dialog);
    
    // Make draggable if jQuery UI is available
    if (typeof jQuery !== 'undefined' && typeof jQuery.ui !== 'undefined') {
      jQuery(dialog).draggable({
        handle: header,
        stop() {
          dialog.style.height = '';
        }
      });
    }
  }
  
  dialog.style.display = 'block';
  updateOffsetDisplay();
}

/*********************************************************************
 * updateOffsetDisplay
 * 
 * Updates the offset display in the dialog to show current offset values.
 *************************************************************************/
function updateOffsetDisplay() {
  const display = document.getElementById('hn-offset-display');
  if (display) {
    display.textContent = `Current offset: X = ${hnLayerOffset.x.toFixed(0)} m, Y = ${hnLayerOffset.y.toFixed(0)} m`;
  }
}

/*********************************************************************
 * refreshHNLayer
 * 
 * Refreshes the house number layer to apply new offsets.
 *************************************************************************/
function refreshHNLayer() {
  log(`Refreshing HN layer with offset: X=${hnLayerOffset.x}m, Y=${hnLayerOffset.y}m`);
  updateLayer();
}

function convertCoordinates(sourceCRS, targetCRS, coordinates) {
  const strippedCoords = stripZ(coordinates);
  if (Array.isArray(strippedCoords[0])) {
    return strippedCoords.map(coord => convertCoordinates(sourceCRS, targetCRS, coord));
  }

  if (typeof strippedCoords[0] === 'number') {
    try {
      return proj4(sourceCRS, targetCRS, strippedCoords);
    } catch (error) {
      log('Error converting coordinates: ' + error);
      return strippedCoords;
    }
  }

  return strippedCoords;
}

// Transform GeoJSON from source CRS to target CRS
function transformGeoJSON(geoJSON, sourceCRS, targetCRS) {
  const isValidCRS = (crs) => typeof crs === 'string' && /^EPSG:\d{4,5}$/.test(crs);

  if (!isValidCRS(sourceCRS) || !isValidCRS(targetCRS)) {
    log('Invalid CRS format');
    return geoJSON;
  }

  if (!proj4.defs[sourceCRS] || !proj4.defs[targetCRS]) {
    log('CRS definition not found in proj4');
    return geoJSON;
  }

  function transformFeature(feature) {
    if (feature.geometry) {
      feature.geometry.coordinates = convertCoordinates(sourceCRS, targetCRS, feature.geometry.coordinates);
    }
    return feature;
  }

  if (geoJSON.type === 'FeatureCollection') {
    geoJSON.features = geoJSON.features.map(transformFeature);
  } else if (geoJSON.type === 'Feature') {
    transformFeature(geoJSON);
  }

  geoJSON.crs = {
    type: 'name',
    properties: { name: targetCRS }
  };

  return geoJSON;
}

// Present feature attributes for user selection
function presentFeaturesAttributesSDK(features, nbFeatures, attributeTypes) {
  injectQhniStyles();
  return new Promise((resolve, reject) => {
    const allAttributes = new Set();
    const sampleSize = Math.min(5, features.length);
    
    features.slice(0, Math.min(10, features.length)).forEach(feature => {
      if (feature.properties) {
        Object.keys(feature.properties).forEach(key => allAttributes.add(key));
      }
    });

    if (allAttributes.size === 0) {
      WazeToastr.Alerts.error('Import Error', 'No attributes found in features');
      reject('No attributes found');
      return;
    }

    const overlay = document.createElement('div');
    overlay.className = 'wme-qhni-overlay';

    const modal = document.createElement('div');
    modal.className = 'wme-qhni-modal';

    const header = document.createElement('div');
    header.className = 'wme-header';
    const title = document.createElement('span');
    title.className = 'wme-header-title';
    title.textContent = 'Select Attributes for Import';
    header.appendChild(title);
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'wme-header-btn';
    closeBtn.textContent = '✕';
    closeBtn.title = 'Cancel';
    header.appendChild(closeBtn);
    modal.appendChild(header);

    const body = document.createElement('div');
    body.className = 'wme-qhni-modal-body';

    const info = document.createElement('p');
    info.style.margin = '0 0 8px';
    info.textContent = `Found ${nbFeatures} features. Review sample data below and select which attributes to map:`;
    body.appendChild(info);

    // Sample features display section
    const sampleSection = document.createElement('div');
    sampleSection.className = 'wme-qhni-sample-box';
    
    const sampleTitle = document.createElement('div');
    sampleTitle.textContent = `Sample Features (showing ${sampleSize} of ${nbFeatures}):`;
    sampleTitle.style.cssText = 'margin: 0 0 8px; font-size: 11px; font-weight: 700; color: var(--content_p1, #202124);';
    sampleSection.appendChild(sampleTitle);

    features.slice(0, sampleSize).forEach((feature, index) => {
      const featureDiv = document.createElement('div');
      featureDiv.className = 'wme-qhni-sample-item';
      
      const featureTitle = document.createElement('div');
      featureTitle.className = 'wme-qhni-sample-title';
      featureTitle.textContent = `Feature ${index + 1}`;
      featureDiv.appendChild(featureTitle);

      if (feature.properties) {
        Object.entries(feature.properties).forEach(([key, value]) => {
          const propDiv = document.createElement('div');
          propDiv.className = 'wme-qhni-sample-prop';
          const keySpan = document.createElement('span');
          keySpan.className = 'wme-qhni-sample-key';
          keySpan.textContent = `${key}: `;
          const valSpan = document.createElement('span');
          valSpan.textContent = value !== null && value !== undefined ? String(value) : 'null';
          propDiv.appendChild(keySpan);
          propDiv.appendChild(valSpan);
          featureDiv.appendChild(propDiv);
        });
      }

      sampleSection.appendChild(featureDiv);
    });

    body.appendChild(sampleSection);

    // Attribute selection section
    const selectionTitle = document.createElement('div');
    selectionTitle.textContent = 'Select Mapping:';
    selectionTitle.style.cssText = 'margin: 10px 0 4px; font-size: 12px; font-weight: 700; color: var(--content_p1, #202124);';
    body.appendChild(selectionTitle);

    const selectors = {};
    attributeTypes.forEach(attrType => {
      const selectId = `wme-qhni-attr-${attrType}`;
      const label = document.createElement('label');
      label.className = 'wme-qhni-field-label';
      label.htmlFor = selectId;
      const isRequired = attrType === 'number';
      const optionalText = isRequired ? '' : ' (optional)';
      const displayName = attrType === 'nepali' ? 'Nepali Name' : attrType.charAt(0).toUpperCase() + attrType.slice(1);
      label.textContent = `${displayName} attribute${optionalText}:`;
      body.appendChild(label);

      const select = document.createElement('select');
      select.id = selectId;
      select.className = 'wme-qhni-select';
      
      const noneOption = document.createElement('option');
      noneOption.value = '';
      noneOption.textContent = '-- Select --';
      select.appendChild(noneOption);

      Array.from(allAttributes).sort().forEach(attr => {
        const option = document.createElement('option');
        option.value = attr;
        option.textContent = attr;
        select.appendChild(option);
      });

      body.appendChild(select);
      selectors[attrType] = select;
    });

    const cleanupModal = () => {
      overlay.remove();
      modal.remove();
    };

    const buttonContainer = document.createElement('div');
    buttonContainer.className = 'wme-qhni-modal-actions';

    const importBtn = document.createElement('button');
    importBtn.type = 'button';
    importBtn.className = 'wme-btn wme-btn-primary';
    importBtn.textContent = 'Import';
    importBtn.onclick = () => {
      const selectedAttrs = {};
      attributeTypes.forEach(attrType => {
        selectedAttrs[attrType] = selectors[attrType].value;
      });

      // Only 'number' attribute is required; 'street' is optional
      if (!selectedAttrs['number']) {
        WazeToastr.Alerts.warning('Import Warning', 'Please select the Number attribute (required)');
        return;
      }

      cleanupModal();
      resolve(selectedAttrs);
    };

    const cancelHandler = () => {
      cleanupModal();
      reject('User cancelled');
    };

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'wme-btn wme-btn-danger';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.onclick = cancelHandler;
    closeBtn.onclick = cancelHandler;

    buttonContainer.appendChild(importBtn);
    buttonContainer.appendChild(cancelBtn);
    body.appendChild(buttonContainer);
    modal.appendChild(body);

    document.body.appendChild(overlay);
    document.body.appendChild(modal);
  });
}

// Parse file based on format
async function parseFileFormat(fileContent, fileext, filename) {
  let geoJSON = null;

  try {
    switch (fileext.toUpperCase()) {
      case 'GEOJSON':
      case 'JSON':
        geoJSON = typeof fileContent === 'string' ? JSON.parse(fileContent) : fileContent;
        break;

      case 'KML':
        if (typeof GeoKMLer !== 'undefined') {
          const geoKMLer = new GeoKMLer();
          const kmlDoc = geoKMLer.read(fileContent);
          // GeoKMLer v3.0+: dropElevation=true, style=false, castTypes=false (keep HN strings), rfc7946Winding=true
          geoJSON = geoKMLer.toGeoJSON(kmlDoc, true, true, false, false, true);
        } else {
          throw new Error('KML parser not available');
        }
        break;

      case 'KMZ':
        if (typeof GeoKMZer !== 'undefined' && typeof GeoKMLer !== 'undefined') {
          const geoKMZer = new GeoKMZer();
          const kmlContentsArray = await geoKMZer.read(fileContent);
          if (!Array.isArray(kmlContentsArray) || kmlContentsArray.length === 0) {
            throw new Error('Failed to extract KML content from KMZ archive');
          }
          
          // KMZ can contain multiple KML files, merge them into one FeatureCollection
          const geoKMLer = new GeoKMLer();
          const allFeatures = [];
          for (const { content } of kmlContentsArray) {
            const kmlDoc = geoKMLer.read(content);
            const kmlGeoJSON = geoKMLer.toGeoJSON(kmlDoc, true, true, false, false, true);
            if (kmlGeoJSON.type === 'FeatureCollection') {
              allFeatures.push(...kmlGeoJSON.features);
            } else if (kmlGeoJSON.type === 'Feature') {
              allFeatures.push(kmlGeoJSON);
            }
          }
          geoJSON = {
            type: 'FeatureCollection',
            features: allFeatures
          };
        } else {
          throw new Error('KMZ/KML parser not available');
        }
        break;

      case 'GPX':
        if (typeof GeoGPXer !== 'undefined') {
          const geoGPXer = new GeoGPXer();
          const gpxDoc = geoGPXer.read(fileContent);
          geoJSON = geoGPXer.toGeoJSON(gpxDoc, false);
        } else {
          throw new Error('GPX parser not available');
        }
        break;

      case 'GML':
        if (typeof GeoGMLer !== 'undefined') {
          const geoGMLer = new GeoGMLer();
          const { xmlDoc, crsName } = geoGMLer.read(fileContent);
          geoJSON = geoGMLer.toGeoJSON({ xmlDoc, crsName });
        } else {
          throw new Error('GML parser not available');
        }
        break;

      case 'WKT':
        if (typeof GeoWKTer !== 'undefined') {
          const geoWKTer = new GeoWKTer();
          const wktDoc = geoWKTer.read(fileContent, filename);
          geoJSON = geoWKTer.toGeoJSON(wktDoc);
        } else {
          throw new Error('WKT parser not available');
        }
        break;

      case 'ZIP':
        if (typeof GeoSHPer !== 'undefined') {
          const geoSHPer = new GeoSHPer();
          await geoSHPer.read(fileContent);
          const shpResult = geoSHPer.toGeoJSON();
          // GeoSHPer returns an Array of FeatureCollections when a ZIP contains multiple shapefiles
          if (Array.isArray(shpResult)) {
            geoJSON = {
              type: 'FeatureCollection',
              crs: shpResult[0]?.crs,
              features: shpResult.flatMap(fc => fc?.features || [])
            };
          } else {
            geoJSON = shpResult;
          }
        } else {
          throw new Error('Shapefile parser not available');
        }
        break;

      default:
        throw new Error(`Unsupported file format: ${fileext}`);
    }

    if (!geoJSON) {
      throw new Error('Failed to parse file');
    }

    // Ensure it's a FeatureCollection
    if (geoJSON.type === 'Feature') {
      geoJSON = {
        type: 'FeatureCollection',
        features: [geoJSON]
      };
    } else if (geoJSON.type !== 'FeatureCollection') {
      // Handle bare geometries
      geoJSON = {
        type: 'FeatureCollection',
        features: [{
          type: 'Feature',
          geometry: geoJSON,
          properties: {}
        }]
      };
    }

    // Strip Z coordinates from all features to ensure 2D compatibility
    geoJSON = stripZFromGeoJSON(geoJSON);

    return geoJSON;
  } catch (error) {
    log('Error parsing file: ' + error.message);
    WazeToastr.Alerts.error('Parse Error', 'Failed to parse file: ' + error.message);
    throw error;
  }
}

// Handle file import
async function handleFileImport(file) {
  const fileName = file.name;
  const lastDotIndex = fileName.lastIndexOf('.');
  const fileext = lastDotIndex !== -1 ? fileName.substring(lastDotIndex + 1).toUpperCase() : '';
  const filename = lastDotIndex !== -1 ? fileName.substring(0, lastDotIndex) : fileName;

  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = async (e) => {
      try {
        let fileContent = e.target.result;

        // Parse the file
        let geoJSON = await parseFileFormat(fileContent, fileext, filename);

        if (!geoJSON || !geoJSON.features || geoJSON.features.length === 0) {
          WazeToastr.Alerts.error('Import Error', 'No features found in file');
          reject('No features found');
          return;
        }

        // Determine source CRS
        let sourceCRS = 'EPSG:4326';
        if (geoJSON.crs && geoJSON.crs.properties && geoJSON.crs.properties.name) {
          let crsName = geoJSON.crs.properties.name;
          if (typeof crsName === 'string') {
            sourceCRS = projectionMap[crsName] || crsName;
          }
        }

        // Transform to WGS84 if needed
        if (sourceCRS !== 'EPSG:4326') {
          geoJSON = transformGeoJSON(geoJSON, sourceCRS, 'EPSG:4326');
        }

        // Ask user to select attributes
        const selectedAttrs = await presentFeaturesAttributesSDK(
          geoJSON.features,
          geoJSON.features.length,
          ['street', 'number', 'nepali']
        );
        
        // Store selected Nepali attribute for use in layer hover display
        if (selectedAttrs.nepali) {
          selectedNepaliAttribute = selectedAttrs.nepali;
          log(`Selected Nepali attribute: ${selectedNepaliAttribute}`);
        }

        // Convert to repository format
        const features = geoJSON.features.map((feature, idx) => {
          const streetValue = selectedAttrs.street ? feature.properties[selectedAttrs.street] : null;
          const numberValue = feature.properties[selectedAttrs.number];
          const nepaliValue = selectedAttrs.nepali ? feature.properties[selectedAttrs.nepali] : null;

          // Only number is required; street is optional
          if (!numberValue) {
            return null;
          }

          // Get center point for the feature
          let point;
          if (feature.geometry.type === 'Point') {
            point = feature.geometry;
          } else {
            const turfFeature = turf.feature(feature.geometry);
            const center = turf.center(turfFeature);
            point = center.geometry;
          }

          // Nepal road name mapping: Marg -> Marga, Street -> St, normalize whitespace
          let normalizedStreet = '';
          if (streetValue) {
            normalizedStreet = normalizeNepalStreetName(String(streetValue));
          }

          const featureObj = {
            type: 'Feature',
            id: `file-${filename}-${idx}`,
            geometry: point,
            properties: {
              street: normalizedStreet,
              streetOriginal: streetValue ? String(streetValue) : '', // Store original name for tooltip display
              number: String(numberValue),
              municipality: filename,
              type: 'active'
            }
          };
          
          // Add Nepali attribute if selected
          if (nepaliValue) {
            featureObj.properties[selectedAttrs.nepali] = nepaliValue;
          }
          
          return featureObj;
        }).filter(f => f !== null);

        if (features.length === 0) {
          WazeToastr.Alerts.error('Import Error', 'No valid features found with selected attributes');
          reject('No valid features');
          return;
        }

        uploadedFileFeatures = features;
        
        // Persist features to IndexedDB
        try {
          await storeUploadedFeatures(fileName);
        } catch (e) {
          log('Error saving features to IndexedDB: ' + e);
        }
        
        // Calculate bounding box of all features
        const allCoords = features.map(f => f.geometry.coordinates);
        const minLon = Math.min(...allCoords.map(c => c[0]));
        const maxLon = Math.max(...allCoords.map(c => c[0]));
        const minLat = Math.min(...allCoords.map(c => c[1]));
        const maxLat = Math.max(...allCoords.map(c => c[1]));

                // Calculate center point
        const centerLon = (minLon + maxLon) / 2;
        const centerLat = (minLat + maxLat) / 2;

       WazeToastr.Alerts.success('Import Success', `Loaded ${features.length} features from ${fileName}. Zooming to data location...`);
        
        // Zoom to the uploaded features using the correct SDK method
        try {
          await wmeSDK.Map.setMapCenter({ 
            lonLat: { lon: centerLon, lat: centerLat }, 
            zoomLevel: 19 
          });
        } catch (e) {
          log('Error zooming to features: ' + e);
          WazeToastr.Alerts.warning('Zoom Notice', 'Please pan/zoom to the data location manually');
        }        

        resolve(features);
      } catch (error) {
        log('Error processing file: ' + error);
        WazeToastr.Alerts.error('Import Error', 'Failed to process file');
        reject(error);
      }
    };

    reader.onerror = () => {
      WazeToastr.Alerts.error('File Error', 'Failed to read file');
      reject('File read error');
    };

    if (fileext === 'ZIP' || fileext === 'KMZ') {
      reader.readAsArrayBuffer(file);
    } else {
      reader.readAsText(file);
    }
  });
}

let Messages = function() {
  let lookup = new Map();
  let container = document.createElement('div');
  container.style.position = 'absolute';
  container.style.bottom = '35px';
  container.style.width = '100%';
  container.style.pointerEvents = 'none';

  return {
    init: async () => (await wmeSDK.Map.getMapViewportElement()).appendChild(container),
    add: (id, innerHTML, approximateSize) => {
      let message = document.createElement('div');
      message.style.margin = '5px auto';
      message.style.width = approximateSize;
      message.style.textAlign = 'center';
      message.style.background = 'rgba(0, 0, 0, 0.5)';
      message.style.color = 'white';
      message.style.borderRadius = '3px';
      message.style.padding = '5px 15px';
      message.style.display = 'none';
      message.innerHTML = innerHTML;
      container.appendChild(message);
      lookup.set(id, message);
    },
    show: (id, params) => {
      let message = lookup.get(id);
      params?.forEach((value, key) => message.querySelector(key).textContent = value);
      message.style.display = null;
    },
    hide: (id) => {
      lookup.get(id).style.display = 'none';
    }
  };
}();
Messages.add('loading', '<i class="fa fa-pulse fa-spinner"></i> Loading address points', '300px');
Messages.add('autocomplete', '⭐ <span class="qhni-number"></span> missing house <span class="qhni-unit"></span> visible. <span class="qhni-shortcut"></span>', '500px');

let Shortcut = function() {
  const AUTOCOMPLETE_ID = "QuickHNImporterAutocomplete";
  const AUTOCOMPLETE_STORAGE = "qhni-autocomplete-shortcut";
  const TOGGLE_MODE_ID = "QuickHNImporterToggleMode";
  const TOGGLE_MODE_STORAGE = "qhni-toggle-mode-shortcut";
  let added = false;

  const loadSavedShortcut = (storageKey) => {
    try {
      const saved = localStorage.getItem(storageKey);
      return saved ? JSON.parse(saved) : null;
    } catch (e) {
      return null;
    }
  };

  const resolveSavedKeys = async (storageKey) => {
    const saved = loadSavedShortcut(storageKey);
    if (!saved) return null;
    const candidates = typeof WMEKeyCodes !== 'undefined'
      ? WMEKeyCodes.comboCandidates(saved)
      : [saved.combo || saved.keys].filter(Boolean);
    for (const candidate of candidates) {
      if (!(await wmeSDK.Shortcuts.areShortcutKeysInUse({ shortcutKeys: candidate }))) {
        return candidate;
      }
    }
    return null;
  };

  const saveShortcut = async (shortcutId, storageKey) => {
    if (!added || !wmeSDK) return null;
    try {
      const allShortcuts = await wmeSDK.Shortcuts.getAllShortcuts();
      const entry = allShortcuts.find(s => s.shortcutId === shortcutId);
      if (!entry || !entry.shortcutKeys) {
        localStorage.removeItem(storageKey);
        return null;
      }
      const record = typeof WMEKeyCodes !== 'undefined'
        ? WMEKeyCodes.normalize(entry.shortcutKeys)
        : { raw: null, combo: entry.shortcutKeys, keys: entry.shortcutKeys };
      localStorage.setItem(storageKey, JSON.stringify(record));
      return record;
    } catch (e) {
      return null;
    }
  };

  let autocompleteCallback = async () => {
    if (!autocompleteFeatures.length) {
      return;
    }
    const allStreets = await wmeSDK.DataModel.Streets.getAll();
    const normalizedStreetSet = new Set(allStreets.map(street => normalizeNepalStreetName(street.name).toLowerCase()));
    const addedList = [];
    for (const feature of autocompleteFeatures) {
      // Try to find nearest segment with name match to latch to
      let nearestSegment = await findNearestSegment(feature, true);
      if (!nearestSegment) {
        nearestSegment = await findNearestSegment(feature, false);
      }
      if (!nearestSegment) {
        continue;
      }
      if (shouldAddAsRpp(feature)) {
        try {
          await createRppForFeature(nearestSegment, feature, false);
          if (isHideAddedRppEnabled()) {
            await wmeSDK.Map.removeFeatureFromLayer({ layerName: LAYER_NAME, featureId: feature.id });
          } else {
            addedList.push(feature);
          }
        } catch (err) {
          log('Error creating RPP during autofill: ' + err);
        }
      } else {
        // Store house number
        await wmeSDK.DataModel.HouseNumbers.addHouseNumber({
          number: feature.properties.number,
          point: feature.geometry,
          segmentId: nearestSegment.id
        });
        // Add to streetNumbers
        if (feature.properties.street) {
          const normalizedStreet = normalizeNepalStreetName(feature.properties.street).toLowerCase();
          if (normalizedStreetSet.has(normalizedStreet)) {
            if (!streetNumbers.has(normalizedStreet)) {
              streetNumbers.set(normalizedStreet, new Set());
            }
            streetNumbers.get(normalizedStreet).add(simplifyNumber(feature.properties.number));
          }
        }
        addedList.push(feature);
      }
    }
    Messages.hide('autocomplete');
    await wmeSDK.Map.redrawLayer({ layerName: LAYER_NAME });
    await applyClickThroughToAddedFeatures(addedList);
  };

  return {
    activate: async () => {
      if (added) {
        return;
      }
      const [autoKeys, toggleKeys] = await Promise.all([
        resolveSavedKeys(AUTOCOMPLETE_STORAGE),
        resolveSavedKeys(TOGGLE_MODE_STORAGE)
      ]);
      await wmeSDK.Shortcuts.createShortcut({
        shortcutKeys: autoKeys,
        shortcutId: AUTOCOMPLETE_ID,
        description: "Autofill missing visible house numbers",
        callback: autocompleteCallback
      });
      await wmeSDK.Shortcuts.createShortcut({
        shortcutKeys: toggleKeys,
        shortcutId: TOGGLE_MODE_ID,
        description: "Toggle House Number / RPP add mode",
        callback: () => toggleAddMode(true)
      });
      added = true;
    },
    getDisplayKey: async () => {
      const record = await saveShortcut(AUTOCOMPLETE_ID, AUTOCOMPLETE_STORAGE);
      return record?.combo || record?.keys || null;
    },
    deactivate: async () => {
      if (!added) {
        return;
      }
      await Promise.all([
        saveShortcut(AUTOCOMPLETE_ID, AUTOCOMPLETE_STORAGE),
        saveShortcut(TOGGLE_MODE_ID, TOGGLE_MODE_STORAGE)
      ]);
      added = false;
      for (const id of [AUTOCOMPLETE_ID, TOGGLE_MODE_ID]) {
        try {
          await wmeSDK.Shortcuts.deleteShortcut({ shortcutId: id });
        } catch (e) {}
      }
    }
  };
}();

let Repository = function() {
  let directory = new Map();

  return {
    getExtentData: async function(extent) {
      let features = [];
      const [extLeft, extBottom, extRight, extTop] = extent;

      // Add uploaded file features that are within extent
      if (uploadedFileFeatures && uploadedFileFeatures.length > 0) {
        if (debug) {
          log(`Processing ${uploadedFileFeatures.length} uploaded features for extent`);
        }
        const fileFeatures = uploadedFileFeatures.filter((feature) => {
          try {
            const [lon, lat] = feature.geometry.coordinates;
            const inBounds = lon >= extLeft && lon <= extRight && lat >= extBottom && lat <= extTop;
            if (inBounds) {
              directory.set(feature.id, feature);
            }
            return inBounds;
          } catch (e) {
            return false;
          }
        });
        if (debug) {
          log(`Found ${fileFeatures.length} uploaded features within current extent`);
        }
        features = features.concat(fileFeatures);
      }

      // Add URL features that are within extent
      if (urlFeatures && urlFeatures.length > 0) {
        if (debug) {
          log(`Processing ${urlFeatures.length} URL features for extent`);
        }
        const urlFeaturesInExtent = urlFeatures.filter((feature) => {
          try {
            const [lon, lat] = feature.geometry.coordinates;
            const inBounds = lon >= extLeft && lon <= extRight && lat >= extBottom && lat <= extTop;
            if (inBounds) {
              directory.set(feature.id, feature);
            }
            return inBounds;
          } catch (e) {
            return false;
          }
        });
        if (debug) {
          log(`Found ${urlFeaturesInExtent.length} URL features within current extent`);
        }
        features = features.concat(urlFeaturesInExtent);
      }

      // Remove duplicate municipality+street+number combinations (mostly boxes at the same location)
      let processedHouseNumbers = new Set();
      return features.filter((feature) => {
        let houseNumberKey = feature.properties.municipality + "|" + feature.properties.street + "|" + feature.properties.number;
        if (!processedHouseNumbers.has(houseNumberKey)) {
          processedHouseNumbers.add(houseNumberKey);
          return true;
        }
        return false;
      });
    },
    getFeatureById: (featureId) => directory.get(featureId),
    getDirectory: () => directory,
    clearAll: async () => {
      if (wmeSDK) {
        try {
          await wmeSDK.Map.removeAllFeaturesFromLayer({ layerName: LAYER_NAME });
        } catch (e) {}
      }
      directory.clear();

      // NOTE: We do NOT clear uploadedFileFeatures or urlFeatures arrays here
      // because they contain persistent data loaded from IndexedDB.
      // Those arrays should only be cleared explicitly via their respective
      // clear/delete functions (clearUploadedFeatures, clearURLFeatures)
    }
  };
}();
  
// Helper to update the sidebar status box consistently across light & dark themes
function setUploadStatus(text, tone = 'idle') {
  const status = document.getElementById('qhni-upload-status');
  if (!status) return;
  status.textContent = text;
  status.className = 'wme-qhni-status' + (tone !== 'idle' ? ` is-${tone}` : '');
}

// Create file upload UI in sidebar (wme-ui Mode A)
async function createFileUploadUI() {
  try {
    injectQhniStyles();
    const { tabLabel, tabPane } = await wmeSDK.Sidebar.registerScriptTab();
    tabLabel.textContent = '🏠QHN4NP';
    tabLabel.title = 'Quick HN Importer for NP';

    // Panel root
    const container = document.createElement('div');
    container.id = 'qhni-file-upload-container';
    container.className = 'wme-script-panel wme-qhni-panel';

    // House crimson script heading
    const header = document.createElement('div');
    header.className = 'wme-header';
    const headerTitle = document.createElement('a');
    headerTitle.className = 'wme-header-title';
    headerTitle.href = 'https://greasyfork.org/en/scripts/566190-wme-quick-hn-importer-for-np';
    headerTitle.target = '_blank';
    headerTitle.rel = 'noopener noreferrer';
    headerTitle.textContent = 'Quick HN Importer for NP';
    header.appendChild(headerTitle);

    const version = document.createElement('span');
    version.className = 'wme-header-version';
    version.textContent = `v${scriptVersion}`;
    header.appendChild(version);
    container.appendChild(header);

    // Status box
    const status = document.createElement('div');
    status.id = 'qhni-upload-status';
    status.className = 'wme-qhni-status';
    if (uploadedFileFeatures.length > 0 && urlFeatures.length > 0) {
      status.textContent = `✅ File: ${uploadedFileFeatures.length} features | URL: ${urlFeatures.length} features`;
      status.classList.add('is-ok');
    } else if (uploadedFileFeatures.length > 0) {
      status.textContent = `✅ Restored ${uploadedFileFeatures.length} features from previous session`;
      status.classList.add('is-ok');
    } else if (urlFeatures.length > 0) {
      status.textContent = `✅ Restored ${urlFeatures.length} Metric House features`;
      status.classList.add('is-ok');
    } else {
      status.textContent = 'No file loaded';
    }
    container.appendChild(status);

    // Card 1: File Import
    const importCard = document.createElement('div');
    importCard.className = 'wme-card';
    importCard.innerHTML = '<div class="wme-card-header"><span class="wme-card-title">File Import</span></div>';
    const importBody = document.createElement('div');
    importBody.className = 'wme-card-body';

    const formats = document.createElement('div');
    formats.className = 'wme-qhni-formats';
    formats.innerHTML = '<strong>Formats:</strong> GeoJSON, KML, KMZ, GML, GPX, WKT, ZIP (Shapefile)';
    importBody.appendChild(formats);

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.id = 'qhni-file-input';
    fileInput.accept = '.geojson,.json,.kml,.kmz,.gml,.gpx,.wkt,.zip';
    fileInput.style.display = 'none';
    importBody.appendChild(fileInput);

    const uploadBtn = document.createElement('button');
    uploadBtn.type = 'button';
    uploadBtn.className = 'wme-btn wme-btn-success';
    uploadBtn.textContent = '📁 Choose File';
    uploadBtn.onclick = () => fileInput.click();
    importBody.appendChild(uploadBtn);

    const offsetBtn = document.createElement('button');
    offsetBtn.type = 'button';
    offsetBtn.className = 'wme-btn wme-btn-primary';
    offsetBtn.textContent = '↕️ Configure Offset';
    offsetBtn.onclick = () => showHNLayerOffsetDialog();
    importBody.appendChild(offsetBtn);

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'wme-btn wme-btn-danger';
    clearBtn.textContent = '🗑️ Clear Uploaded Data';
    clearBtn.onclick = async () => {
      await clearUploadedData();
    };
    importBody.appendChild(clearBtn);

    importCard.appendChild(importBody);
    container.appendChild(importCard);

    // Card 2: URL Data Source
    const urlCard = document.createElement('div');
    urlCard.className = 'wme-card';
    urlCard.innerHTML = '<div class="wme-card-header"><span class="wme-card-title">URL Data Source</span></div>';
    const urlBody = document.createElement('div');
    urlBody.className = 'wme-card-body';

    const checkboxRow = document.createElement('div');
    checkboxRow.className = 'wme-layer-row';

    const urlCheckbox = document.createElement('input');
    urlCheckbox.type = 'checkbox';
    urlCheckbox.id = 'qhni-url-source-checkbox';
    urlCheckbox.className = 'wme-checkbox';
    urlCheckbox.checked = localStorage.getItem('qhni-enable-url-source') === 'true';
    checkboxRow.appendChild(urlCheckbox);

    const checkboxLabel = document.createElement('label');
    checkboxLabel.htmlFor = 'qhni-url-source-checkbox';
    checkboxLabel.className = 'wme-layer-label';
    checkboxLabel.textContent = 'Load Metric House for LMC';
    checkboxRow.appendChild(checkboxLabel);
    urlBody.appendChild(checkboxRow);

    const urlInfo = document.createElement('div');
    urlInfo.className = 'wme-qhni-hint';
    urlInfo.style.marginBottom = '0';
    urlInfo.textContent = 'Loads house numbers from Lalitpur Metropolitan City API.';
    urlBody.appendChild(urlInfo);

    urlCard.appendChild(urlBody);
    container.appendChild(urlCard);

    // Handle checkbox state change - load or unload URL data
    urlCheckbox.addEventListener('change', async () => {
      const isChecked = urlCheckbox.checked;
      log(`[URL-Checkbox] State changed: ${isChecked ? 'CHECKED (enabling)' : 'UNCHECKED (disabling)'}`);
      localStorage.setItem('qhni-enable-url-source', isChecked);
      log(`[URL-Checkbox] Saved state to localStorage: ${isChecked}`);
      
      if (isChecked) {
        log('[URL-Checkbox] Starting URL data load process');
        try {
          setUploadStatus('⏳ Loading Metric House data...', 'warn');
          
          log('[URL-Checkbox] Calling fetchMetricHouseData()');
          const features = await fetchMetricHouseData();
          urlFeatures = features;
          log(`[URL-Checkbox] Fetch completed: ${features.length} features received`);
          
          if (features.length > 0) {
            log('[URL-Checkbox] Storing features to IndexedDB');
            await storeURLFeatures();
            log('[URL-Checkbox] Storage completed');
            
            WazeToastr.Alerts.success('Data Loaded', `Loaded ${features.length} Metric House features from LMC`);
            
            if (uploadedFileFeatures.length > 0) {
              setUploadStatus(`✅ File: ${uploadedFileFeatures.length} features | URL: ${urlFeatures.length} features`, 'ok');
              log(`[URL-Checkbox] Status: Combined ${uploadedFileFeatures.length} file + ${urlFeatures.length} URL features`);
            } else {
              setUploadStatus(`✅ Loaded ${urlFeatures.length} Metric House features`, 'ok');
              log(`[URL-Checkbox] Status: ${urlFeatures.length} URL features only`);
            }
            
            log('[URL-Checkbox] Calling updateLayer() to display features');
            await updateLayer();
            log('[URL-Checkbox] URL data load process completed successfully');
          } else {
            log('[URL-Checkbox] No features loaded, reverting checkbox state');
            urlCheckbox.checked = false;
            localStorage.setItem('qhni-enable-url-source', 'false');
            
            if (uploadedFileFeatures.length > 0) {
              setUploadStatus(`✅ Restored ${uploadedFileFeatures.length} features from file`, 'ok');
            } else {
              setUploadStatus('No file loaded', 'idle');
            }
            log('[URL-Checkbox] No features loaded, checkbox disabled');
          }
        } catch (error) {
          log('[URL-Checkbox] ERROR during load: ' + error);
          log('[URL-Checkbox] Stack trace: ' + (error.stack || 'No stack trace'));
          WazeToastr.Alerts.error('Load Failed', 'Failed to load Metric House data');
          urlCheckbox.checked = false;
          localStorage.setItem('qhni-enable-url-source', 'false');
          log('[URL-Checkbox] Reverted checkbox state due to error');
          
          if (uploadedFileFeatures.length > 0) {
            setUploadStatus(`✅ Restored ${uploadedFileFeatures.length} features from file`, 'ok');
          } else {
            setUploadStatus('No file loaded', 'idle');
          }
        }
      } else {
        log('[URL-Checkbox] Starting URL data unload process');
        try {
          log(`[URL-Checkbox] Current URL features in memory: ${urlFeatures.length}`);
          
          log('[URL-Checkbox] Clearing all features from layer');
          await wmeSDK.Map.removeAllFeaturesFromLayer({
            layerName: LAYER_NAME
          });
          log('[URL-Checkbox] Layer cleared');
          
          log('[URL-Checkbox] Calling clearURLFeatures()');
          await clearURLFeatures();
          log('[URL-Checkbox] URL features cleared successfully');
          
          WazeToastr.Alerts.info('Data Removed', 'Metric House data removed from display');
          
          if (uploadedFileFeatures.length > 0) {
            setUploadStatus(`✅ Restored ${uploadedFileFeatures.length} features from file`, 'ok');
            log(`[URL-Checkbox] Status: ${uploadedFileFeatures.length} file features remaining`);
          } else {
            setUploadStatus('No file loaded', 'idle');
            log('[URL-Checkbox] Status: No features remaining');
          }
          
          log('[URL-Checkbox] Calling updateLayer() to refresh display');
          await updateLayer();
          log('[URL-Checkbox] URL data unload process completed successfully');
        } catch (error) {
          log('[URL-Checkbox] ERROR during unload: ' + error);
          log('[URL-Checkbox] Stack trace: ' + (error.stack || 'No stack trace'));
        }
      }
    });

    fileInput.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;

      setUploadStatus('⏳ Processing file...', 'warn');

      try {
        const features = await handleFileImport(file);
        
        if (urlFeatures.length > 0) {
          setUploadStatus(`✅ File: ${features.length} features | URL: ${urlFeatures.length} features`, 'ok');
        } else {
          setUploadStatus(`✅ Loaded ${features.length} features from ${file.name}`, 'ok');
        }
        
        // Wait for zoom to complete, then update layer
        setTimeout(() => {
          updateLayer();
        }, 1000);
      } catch (error) {
        setUploadStatus(`❌ Failed to load file: ${error.message || 'Unknown error'}`, 'err');
      }

      // Reset file input
      fileInput.value = '';
    });

    // Card 3: Add Mode & RPP Support
    const rppCard = document.createElement('div');
    rppCard.className = 'wme-card';
    rppCard.innerHTML = '<div class="wme-card-header"><span class="wme-card-title">Add Mode &amp; RPP</span></div>';
    const rppBody = document.createElement('div');
    rppBody.className = 'wme-card-body';

    const modeTabs = document.createElement('div');
    modeTabs.className = 'wme-tabs';
    modeTabs.setAttribute('role', 'group');
    modeTabs.setAttribute('aria-label', 'Click add mode');

    const currentMode = getAddMode();
    [
      ['qhni-mode-hn', 'hn', '🔢 HN'],
      ['qhni-mode-rpp', 'rpp', '🏡 RPP'],
      ['qhni-mode-auto', 'auto', '✨ Auto']
    ].forEach(([id, modeVal, label]) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = id;
      btn.className = 'wme-tab' + (currentMode === modeVal ? ' wme-tab-active' : '');
      btn.setAttribute('aria-pressed', String(currentMode === modeVal));
      btn.textContent = label;
      btn.onclick = () => setAddMode(modeVal, false);
      modeTabs.appendChild(btn);
    });
    rppBody.appendChild(modeTabs);

    const modeHint = document.createElement('div');
    modeHint.className = 'wme-qhni-hint';
    modeHint.textContent = 'Auto: plain/hyphenated (10, 261-1) → HN; slash (301/60-1, 200/1) → RPP.';
    rppBody.appendChild(modeHint);

    const lockRow = document.createElement('div');
    lockRow.className = 'wme-qhni-select-row';
    const lockLabel = document.createElement('label');
    lockLabel.htmlFor = 'qhni-rpp-lock-select';
    lockLabel.className = 'wme-qhni-select-label';
    lockLabel.textContent = 'Auto-lock new RPP:';
    const lockSelect = document.createElement('select');
    lockSelect.id = 'qhni-rpp-lock-select';
    lockSelect.className = 'wme-qhni-select';
    [
      ['', 'None (default)'],
      ['0', 'L1'],
      ['1', 'L2'],
      ['2', 'L3'],
      ['3', 'L4'],
      ['4', 'L5'],
      ['5', 'L6']
    ].forEach(([val, text]) => {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = text;
      lockSelect.appendChild(opt);
    });
    const savedLockRank = getRppAutoLockRank();
    lockSelect.value = savedLockRank !== null ? String(savedLockRank) : '';
    lockSelect.addEventListener('change', () => {
      localStorage.setItem('qhni-rpp-lock-rank', lockSelect.value);
    });
    lockRow.appendChild(lockLabel);
    lockRow.appendChild(lockSelect);
    rppBody.appendChild(lockRow);

    const rppDedupRow = document.createElement('div');
    rppDedupRow.className = 'wme-layer-row';
    const rppDedupCheckbox = document.createElement('input');
    rppDedupCheckbox.type = 'checkbox';
    rppDedupCheckbox.id = 'qhni-rpp-dedup-checkbox';
    rppDedupCheckbox.className = 'wme-checkbox';
    rppDedupCheckbox.checked = isRppDuplicateCheckEnabled();
    const rppDedupLabel = document.createElement('label');
    rppDedupLabel.htmlFor = 'qhni-rpp-dedup-checkbox';
    rppDedupLabel.className = 'wme-layer-label';
    rppDedupLabel.textContent = 'Detect existing RPPs as duplicates';
    rppDedupRow.appendChild(rppDedupCheckbox);
    rppDedupRow.appendChild(rppDedupLabel);
    rppBody.appendChild(rppDedupRow);

    const hideRppRow = document.createElement('div');
    hideRppRow.className = 'wme-layer-row';
    const hideRppCheckbox = document.createElement('input');
    hideRppCheckbox.type = 'checkbox';
    hideRppCheckbox.id = 'qhni-hide-added-rpp-checkbox';
    hideRppCheckbox.className = 'wme-checkbox';
    hideRppCheckbox.checked = isHideAddedRppEnabled();
    hideRppCheckbox.addEventListener('change', async () => {
      localStorage.setItem('qhni-hide-added-rpp', String(hideRppCheckbox.checked));
      await updateLayer();
    });
    const hideRppLabel = document.createElement('label');
    hideRppLabel.htmlFor = 'qhni-hide-added-rpp-checkbox';
    hideRppLabel.className = 'wme-layer-label';
    hideRppLabel.textContent = 'Hide already-added RPP circles';
    hideRppRow.appendChild(hideRppCheckbox);
    hideRppRow.appendChild(hideRppLabel);
    rppBody.appendChild(hideRppRow);

    const placesNotice = document.createElement('div');
    placesNotice.id = 'qhni-rpp-places-notice';
    placesNotice.style.cssText = 'display: none; margin-top: 6px; padding: 6px 8px; border-radius: 4px; background: var(--surface_default, #f8f9fa); border: 1px solid var(--hairline, #dadce0); border-left: 3px solid #b26a00;';

    const placesNoticeText = document.createElement('div');
    placesNoticeText.className = 'wme-qhni-hint';
    placesNoticeText.style.cssText = 'margin: 0 0 6px; color: #b26a00;';
    placesNoticeText.textContent = 'Residential Places layer is off — enable it to detect existing RPPs.';
    placesNotice.appendChild(placesNoticeText);

    const enablePlacesBtn = document.createElement('button');
    enablePlacesBtn.type = 'button';
    enablePlacesBtn.className = 'wme-btn wme-btn-secondary';
    enablePlacesBtn.textContent = 'Enable Residential Places';
    enablePlacesBtn.onclick = async () => {
      try {
        const placesVisible = await wmeSDK.LayerSwitcher.getWMELayerVisibility({ layerName: 'places' });
        if (!placesVisible) {
          await wmeSDK.LayerSwitcher.setWMELayerVisibility({ layerName: 'places', visibility: true });
        }
        const residentialCheckbox = document.getElementById('layer-switcher-item_residential_places');
        if (residentialCheckbox && !residentialCheckbox.checked) {
          residentialCheckbox.click();
        }
        await updatePlacesLayerNotice();
        await rebuildRppNumbers();
        await updateLayer();
      } catch (e) {
        log('Error enabling Residential Places layer: ' + e);
      }
    };
    placesNotice.appendChild(enablePlacesBtn);
    rppBody.appendChild(placesNotice);

    rppDedupCheckbox.addEventListener('change', async () => {
      localStorage.setItem('qhni-enable-rpp-dedup', String(rppDedupCheckbox.checked));
      await updatePlacesLayerNotice();
      await rebuildRppNumbers();
      await updateLayer();
    });

    rppCard.appendChild(rppBody);
    container.appendChild(rppCard);

    // Card 4: Collapsible Matching & Notes (persisted in localStorage)
    const NOTES_STORAGE_KEY = 'qhni-card-notes-collapsed';
    const notesCollapsed = localStorage.getItem(NOTES_STORAGE_KEY) === 'true';

    const notesCard = document.createElement('div');
    notesCard.className = 'wme-card wme-card-collapsible' + (notesCollapsed ? ' wme-card-collapsed' : '');

    const notesHeader = document.createElement('div');
    notesHeader.className = 'wme-card-header';
    notesHeader.setAttribute('role', 'button');
    notesHeader.setAttribute('tabindex', '0');
    notesHeader.setAttribute('aria-expanded', String(!notesCollapsed));

    const notesCaret = document.createElement('span');
    notesCaret.className = 'wme-caret';
    notesCaret.textContent = notesCollapsed ? '▸' : '▾';
    notesHeader.appendChild(notesCaret);

    const notesTitle = document.createElement('span');
    notesTitle.className = 'wme-card-title';
    notesTitle.textContent = 'Name Matching & Notes';
    notesHeader.appendChild(notesTitle);

    const toggleNotes = () => {
      const isCollapsed = notesCard.classList.toggle('wme-card-collapsed');
      notesHeader.setAttribute('aria-expanded', String(!isCollapsed));
      notesCaret.textContent = isCollapsed ? '▸' : '▾';
      localStorage.setItem(NOTES_STORAGE_KEY, String(isCollapsed));
    };
    notesHeader.addEventListener('click', toggleNotes);
    notesHeader.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleNotes();
      }
    });

    const notesBody = document.createElement('div');
    notesBody.className = 'wme-card-body wme-qhni-notes';
    notesBody.innerHTML =
      '<div>Matched &amp; replaced automatically:</div>' +
      '<div class="wme-qhni-rules">' +
      '<b>Marg</b> <i class="fa fa-arrow-right"></i> <b>Marga</b><br>' +
      '<b>Street</b> <i class="fa fa-arrow-right"></i> <b>St</b><br>' +
      '<b>Road</b> <i class="fa fa-arrow-right"></i> <b>Rd</b><br>' +
      '<b>Saraswoti</b> <i class="fa fa-arrow-right"></i> <b>Saraswati</b>' +
      '</div>' +
      '<div><b>Note:</b><br>' +
      '1. For Nepali text, select the appropriate attribute during import.<br>' +
      '2. Tooltips display the original street name from the file or URL for reference only.<br>' +
      '3. Always verify with local community leadership before adding or modifying street names in WME.</div>';

    notesCard.appendChild(notesHeader);
    notesCard.appendChild(notesBody);
    container.appendChild(notesCard);
    
    tabPane.appendChild(container);
  } catch (error) {
    log('Error registering sidebar tab: ' + error);
  }
}

// Clear uploaded file data
async function clearUploadedData() {
  uploadedFileFeatures = [];
  
  // Clear from IndexedDB
  try {
    await clearUploadedFeatures();
  } catch (e) {
    log('Error clearing saved features: ' + e);
  }
  
  if (urlFeatures.length > 0) {
    setUploadStatus(`✅ Restored ${urlFeatures.length} Metric House features`, 'ok');
  } else {
    setUploadStatus('No file loaded', 'idle');
  }

  await updateLayer();
  WazeToastr.Alerts.info('Cleared', 'Uploaded file data cleared');
}

async function init() {
  // Clean up any previous initialization
  await cleanup.all();
  
  // Initialize coordinate transformations
  setupProjectionsAndTransforms();
  
  await Messages.init();

  // Add file upload UI
  await createFileUploadUI();

  // Fix OpenLayers bug where the title tag isn't included in square polygons
  let svgRootContainer = document.querySelector("#WazeMap svg[id*='RootContainer']");
  if (svgRootContainer) {
    let svgObserver = new MutationObserver((mutationList) => {
      mutationList.forEach((mutation) => {
        mutation.addedNodes.forEach((element) => {
          if (element.nodeName == "svg" && element.getAttribute("title") != null && element.querySelector("title") == null) {
            let title = document.createElementNS("http://www.w3.org/2000/svg", "title");
            title.textContent = element.getAttribute("title");
            element.appendChild(title);
          }
        });
      })
    });
    svgObserver.observe(svgRootContainer, {
      childList: true,
      subtree: true,
    });
    cleanup.addObserver(svgObserver);
  }
  await wmeSDK.Map.addLayer({
    layerName: LAYER_NAME,
    styleContext: {
      fillColor: ({ feature }) => feature.properties && feature.properties.street && !streetNames.has(feature.properties.street.toLowerCase()) ? '#bb3333' : (feature.properties.street && selectedStreetNames.includes(feature.properties.street.toLowerCase()) ? '#99ee99' : '#fb9c4f'),
      radius: ({ feature }) => feature.properties && feature.properties.number ? Math.max(8 + feature.properties.number.length * 2, 10) : 10,
      opacity: ({ feature }) => isHouseNumberAlreadyAdded(feature) ? 0.3 : 1,
      cursor: ({ feature }) => isHouseNumberAlreadyAdded(feature) ? '' : 'pointer',
      title: ({ feature }) => {
        if (!feature.properties || !feature.properties.number) return '';
        let titleText = '';
        
        // Add street name if available
        if (feature.properties.street) {
          titleText += feature.properties.street + ' - ';
        }
        
        // Add house number
        titleText += feature.properties.number;
        
        // Add Nepali text if available (for uploaded data, use selected nepali attribute; for URL data, use rd_nanep)
        let nepaliValue = null;
        if (selectedNepaliAttribute && feature.properties[selectedNepaliAttribute]) {
          nepaliValue = feature.properties[selectedNepaliAttribute];
        } else if (feature.properties.rd_nanep) {
          // For URL data from Metric House API
          nepaliValue = feature.properties.rd_nanep;
        }
        
        if (nepaliValue) {
          const nepaliText = typeof preeti === 'function' ? preeti(nepaliValue) : nepaliValue;
          if (nepaliText) {
            titleText += '\n' + nepaliText;
          }
        }
        
        // Add original street name if available
        if (feature.properties.streetOriginal) {
          titleText += '\n' + feature.properties.streetOriginal;
        }

        // Indicate if already added as HN or RPP, or preview Auto target
        if (hasNumberInMap(streetNumbers, feature)) {
          titleText += '\n(Added: HN)';
        } else if (isRppDuplicateCheckEnabled() && hasNumberInMap(rppNumbers, feature)) {
          titleText += '\n(Added: RPP)';
        } else if (getAddMode() === 'auto') {
          titleText += detectFeatureAddType(feature.properties.number) === 'rpp'
            ? '\n(Auto → RPP)'
            : '\n(Auto → HN)';
        }
        
        return titleText;
      },
      number: ({ feature }) => feature.properties && feature.properties.number ? feature.properties.number : ''
    },
    styleRules: [
      {
        // Already-added HN/RPP circles are click-through so underlying RPPs can be selected
        predicate: (properties) => isHouseNumberAlreadyAdded({ properties }),
        style: {
          fillColor: '${fillColor}',
          fillOpacity: '${opacity}',
          fontColor: '#111111',
          fontOpacity: '${opacity}',
          fontWeight: 'bold',
          fontSize: '12px',
          strokeColor: '#ffffff',
          strokeOpacity: '${opacity}',
          strokeWidth: 2,
          pointRadius: '${radius}',
          graphicName: 'circle',
          label: '${number}',
          cursor: '${cursor}',
          title: '${title}',
          pointerEvents: 'none'
        }
      },
      {
        predicate: () => true,
        style: {
          fillColor: '${fillColor}',
          fillOpacity: '${opacity}',
          fontColor: '#111111',
          fontOpacity: '${opacity}',
          fontWeight: 'bold',
          fontSize: '12px', // added font size for better visibility
          strokeColor: '#ffffff',
          strokeOpacity: '${opacity}',
          strokeWidth: 2,
          pointRadius: '${radius}',
          graphicName: 'circle', // changed from square to circle for better aesthetics, can be adjusted back if needed
          label: '${number}',
          cursor: '${cursor}',
          title: '${title}',
          pointerEvents: 'visiblePainted'
        }
      }
    ]
  });
  await wmeSDK.Map.setLayerVisibility({ layerName: LAYER_NAME, visibility: false });
  await ensureLayerBelowVenues();
  await wmeSDK.LayerSwitcher.addLayerCheckbox({
    name: LAYER_NAME,
    isChecked: layerEnabled
  });
  wmeSDK.Events.trackLayerEvents({ layerName: LAYER_NAME });

  wmeSDK.Events.trackLayerEvents({ "layerName": "house_numbers" });

  // Sync notice when user toggles WME's Residential Places sub-layer checkbox
  const residentialCheckbox = document.getElementById('layer-switcher-item_residential_places');
  if (residentialCheckbox) {
    const onResidentialToggle = async () => {
      await updatePlacesLayerNotice();
      await rebuildRppNumbers();
      await updateLayer();
    };
    residentialCheckbox.addEventListener('change', onResidentialToggle);
    cleanup.addEvent(() => residentialCheckbox.removeEventListener('change', onResidentialToggle));
  }
  
  // Register event listeners and store cleanup functions
  cleanup.addEvent(
    wmeSDK.Events.on({
      eventName: "wme-layer-checkbox-toggled",
      eventHandler: async ({ checked, name }) => {
        if (name !== LAYER_NAME) return;
        layerEnabled = checked;
        localStorage.setItem('qhni-layer-enabled', String(checked));
        await updateLayer();
      }
    })
  );

  cleanup.addEvent(
    wmeSDK.Events.on({
      eventName: "wme-layer-visibility-changed",
      eventHandler: async () => {
        await ensureLayerBelowVenues();
        await updatePlacesLayerNotice();
        await rebuildRppNumbers();
        await updateLayer();
      }
    })
  );
  
  cleanup.addEvent(
    wmeSDK.Events.on({
      eventName: "wme-map-move-end",
      eventHandler: async () => {
        await rebuildRppNumbers();
        await updateLayer();
      }
    })
  );

  let layerFeatureClickHandler = async (clickEvent) => {
    let feature = Repository.getFeatureById(clickEvent.featureId);
    if (!feature || isHouseNumberAlreadyAdded(feature)) {
      return;
    }

    // Capture current add mode decision at click time (before any async prompt)
    const createAsRpp = shouldAddAsRpp(feature);
    
    // Function to add house number to a segment
    const addHouseNumber = async (segment, feature) => {
      await wmeSDK.Editing.setSelection({
        selection: {
          ids: [ segment.id ],
          objectType: "segment"
        }
      });
      // Store house number
      await wmeSDK.DataModel.HouseNumbers.addHouseNumber({
        number: feature.properties.number,
        point: feature.geometry,
        segmentId: segment.id
      });
      // Add to streetNumbers
      if (feature.properties.street) {
        const normalizedStreet = normalizeNepalStreetName(feature.properties.street).toLowerCase();
        const allStreets = await wmeSDK.DataModel.Streets.getAll();
        const nameMatches = allStreets.some(street => normalizeNepalStreetName(street.name).toLowerCase() === normalizedStreet);
        if (nameMatches) {
          if (!streetNumbers.has(normalizedStreet)) {
            streetNumbers.set(normalizedStreet, new Set());
          }
          streetNumbers.get(normalizedStreet).add(simplifyNumber(feature.properties.number));
        }
      }
      await wmeSDK.Map.redrawLayer({ layerName: LAYER_NAME });
      await applyClickThroughToAddedFeatures([feature]);
    };

    // Function to add a Residential Point Place (RPP)
    const addRPP = async (segment, feature) => {
      try {
        await createRppForFeature(segment, feature, true);
        if (isHideAddedRppEnabled()) {
          await wmeSDK.Map.removeFeatureFromLayer({ layerName: LAYER_NAME, featureId: feature.id });
        } else {
          await wmeSDK.Map.redrawLayer({ layerName: LAYER_NAME });
          await applyClickThroughToAddedFeatures([feature]);
        }
      } catch (error) {
        log('Error creating RPP: ' + error);
        WazeToastr.Alerts.error('RPP Error', `Failed to create RPP: ${error.message || error}`);
      }
    };

    const addFeatureToSegment = (segment, feature) =>
      createAsRpp ? addRPP(segment, feature) : addHouseNumber(segment, feature);
    
    // Try to find nearest segment with name match to latch to
    let nearestSegment = await findNearestSegment(feature, true);
    if (!nearestSegment) {
      nearestSegment = await findNearestSegment(feature, false);
      
      // Check if we found any segment at all
      if (!nearestSegment) {
        const streetMsg = feature.properties.street ? ` for "${feature.properties.street}"` : '';
        WazeToastr.Alerts.error('No Segment Found', `Cannot add house number - no nearby segments found${streetMsg}`);
        return;
      }
      
      // Try to get the street name
      let nearestStreetName = nearestSegment.primaryStreetId
        ? (await wmeSDK.DataModel.Streets.getById({ streetId: nearestSegment.primaryStreetId }))?.name || null
        : null;
      
      // Check if the nearest segment has a street name assigned
      if (!nearestStreetName || nearestStreetName.trim() === '') {
        WazeToastr.Alerts.error(
          'No Street Name', 
          `Cannot add house number - the nearest segment has no street name assigned. Please add a street name to the segment first, then try again.`
        );
        // Select the segment so user can add a name to it
        await wmeSDK.Editing.setSelection({
          selection: {
            ids: [ nearestSegment.id ],
            objectType: "segment"
          }
        });
        return;
      }
      
      // If no street name was provided during import (street attribute not selected),
      // directly add to nearest segment without confirmation
      if (!feature.properties.street || feature.properties.street.trim() === '') {
        await addFeatureToSegment(nearestSegment, feature);
        return;
      }
      
      // Check if this street pair is already cached from a previous decision
      if (isCachedStreetPair(feature.properties.street, nearestStreetName)) {
        log(`Using cached decision for "${feature.properties.street}" -> "${nearestStreetName}"`);
        await addFeatureToSegment(nearestSegment, feature);
        return;
      }
      
      // Show prompt dialog when street name was provided but doesn't match
      const targetKind = createAsRpp ? 'RPP' : 'house number';
      log(`[PROMPT] Showing prompt for street mismatch (${targetKind}):`);
      log(`[PROMPT]   - Feature street: "${feature.properties.street}"`);
      log(`[PROMPT]   - Nearest segment street: "${nearestStreetName}"`);
      log(`[PROMPT]   - House number: "${feature.properties.number}"`);
      
      WazeToastr.Alerts.prompt(
        scriptName,
        `Street name "${feature.properties.street}" could not be found. Do you want to add this ${targetKind} to "${nearestStreetName}"?\n\nEnter the number of minutes to remember this choice (0 = don't remember):`,
        '0',
        async function(inputValue) {
          try {
            log(`[PROMPT] OK callback executed`);
            log(`[PROMPT] Input value received: "${inputValue}" (type: ${typeof inputValue})`);
            
            // Convert string to number
            const duration = Number(inputValue);
            log(`[PROMPT] Converted to number: ${duration} (type: ${typeof duration})`);
            log(`[PROMPT] isNaN: ${isNaN(duration)}`);
            
            if (!isNaN(duration) && duration >= 0) {
              log(`[PROMPT] Duration validation passed: ${duration} >= 0`);
              
              if (duration > 0) {
                log(`[PROMPT] Caching street pair for ${duration} minutes: "${feature.properties.street}" -> "${nearestStreetName}"`);
                addToCacheStreetPair(feature.properties.street, nearestStreetName, duration);
                log(`[PROMPT] Street pair cached successfully`);
              } else {
                log(`[PROMPT] Duration is 0 - not caching street pair`);
              }
              
              log(`[PROMPT] Adding ${targetKind} "${feature.properties.number}" to segment ${nearestSegment.id}`);
              await addFeatureToSegment(nearestSegment, feature);
              log(`[PROMPT] ${targetKind} added successfully`);
            } else {
              log(`[PROMPT] Duration validation FAILED: isNaN=${isNaN(duration)}, value=${duration}`);
              WazeToastr.Alerts.warning(scriptName, 'Invalid input. Please enter a valid number of minutes.');
            }
          } catch (error) {
            log(`[PROMPT] ERROR in OK callback: ${error.message}`);
            log(`[PROMPT] Stack trace: ${error.stack}`);
          }
        },
        function() {
          log(`[PROMPT] Cancel clicked - User cancelled ${targetKind} addition`);
        },
        'text'  // Use 'text' input type for reliability and full control
      );
      log(`[PROMPT] Prompt dialog created and shown`);
      return; // Exit early since we're handling async
    }
    
    // Direct match found, add immediately
    await addFeatureToSegment(nearestSegment, feature);
  };
  
  cleanup.addEvent(
    wmeSDK.Events.on({
      eventName: "wme-layer-feature-clicked",
      eventHandler: layerFeatureClickHandler
    })
  );

  let selectionChangedHandler = async () => {
    let segmentSelection = await wmeSDK.Editing.getSelection();
    if (!segmentSelection || segmentSelection.objectType != 'segment' || segmentSelection.ids.length == 0) {
      selectedStreetNames = [];
    } else {
      const segments = (await Promise.all(
        segmentSelection.ids.map(segmentId => wmeSDK.DataModel.Segments.getById({ segmentId }))
      )).filter(Boolean);
      const streetIds = segments.flatMap(segment => [segment.primaryStreetId, ...(segment.alternateStreetIds || [])]).filter(Boolean);
      const streets = await Promise.all(
        streetIds.map(streetId => wmeSDK.DataModel.Streets.getById({ streetId }))
      );
      selectedStreetNames = streets
        .map(street => street?.name ? normalizeNepalStreetName(street.name).toLowerCase() : null)
        .filter(Boolean);
    }
    await updateLayer();
  };
  
  cleanup.addEvent(
    wmeSDK.Events.on({
      eventName: "wme-selection-changed",
      eventHandler: selectionChangedHandler
    })
  );
  
  // House number & RPP tracking
  wmeSDK.Events.trackDataModelEvents({ dataModelName: "segmentHouseNumbers" });
  wmeSDK.Events.trackDataModelEvents({ dataModelName: "streets" });
  wmeSDK.Events.trackDataModelEvents({ dataModelName: "venues" });
  
  let dataModelObjectsAddedHandler = async (eventData) => {
    if (eventData.dataModelName == "segmentHouseNumbers") {
      const stringIds = eventData.objectIds.filter(id => !Number.isInteger(id));
      await Promise.all(stringIds.map(async segmentHouseNumber => {
        let segmentId = segmentHouseNumber.substring(0, segmentHouseNumber.indexOf("/"));
        let houseNumber = segmentHouseNumber.substring(segmentId.length + 1);
        let segment = await wmeSDK.DataModel.Segments.getById({ segmentId: Number(segmentId) });
        if (!segment) {
          log("Housenumber " + segmentHouseNumber + " could not be matched to segment via the API. Weird, but no blocker");
          return;
        }
        const streetIds = [segment.primaryStreetId, ...(segment.alternateStreetIds || [])].filter(Boolean);
        const streets = await Promise.all(streetIds.map(streetId => wmeSDK.DataModel.Streets.getById({ streetId })));
        streets.forEach(street => {
          if (!street?.name) {
            return;
          }
          const normalizedStreet = normalizeNepalStreetName(street.name).toLowerCase();
          if (!streetNumbers.has(normalizedStreet)) {
            streetNumbers.set(normalizedStreet, new Set());
          }
          streetNumbers.get(normalizedStreet).add(simplifyNumber(houseNumber));
        });
      }));
    } else if (eventData.dataModelName == "streets") {
      const streets = (await Promise.all(
        eventData.objectIds.map(streetId => wmeSDK.DataModel.Streets.getById({ streetId }))
      )).filter(Boolean);
      streets.forEach(street => {
        if (street.name) {
          streetNames.add(normalizeNepalStreetName(street.name).toLowerCase());
        }
      });
    } else if (eventData.dataModelName == "venues") {
      await rebuildRppNumbers();
    }
    await wmeSDK.Map.redrawLayer({ layerName: LAYER_NAME });
  };
  
  cleanup.addEvent(
    wmeSDK.Events.on({
      eventName: "wme-data-model-objects-added",
      eventHandler: dataModelObjectsAddedHandler
    })
  );
  
  let dataModelObjectsRemovedHandler = async (eventData) => {
    if (eventData.dataModelName == "segmentHouseNumbers") {
      const stringIds = eventData.objectIds.filter(id => !Number.isInteger(id));
      await Promise.all(stringIds.map(async segmentHouseNumber => {
        let segmentId = segmentHouseNumber.substring(0, segmentHouseNumber.indexOf("/"));
        let houseNumber = simplifyNumber(segmentHouseNumber.substring(segmentId.length + 1));
        let segment = await wmeSDK.DataModel.Segments.getById({ segmentId: Number(segmentId) });
        if (!segment) {
          log("Housenumber " + segmentHouseNumber + " could not be matched to segment via the API. Weird, but no blocker");
          return;
        }
        const streetIds = [segment.primaryStreetId, ...(segment.alternateStreetIds || [])].filter(Boolean);
        const streets = await Promise.all(streetIds.map(streetId => wmeSDK.DataModel.Streets.getById({ streetId })));
        streets.forEach(street => {
          if (!street?.name) {
            return;
          }
          const normalizedStreet = normalizeNepalStreetName(street.name).toLowerCase();
          if (!streetNumbers.has(normalizedStreet)) {
            return;
          }
          streetNumbers.get(normalizedStreet)?.delete(houseNumber);
          if (streetNumbers.get(normalizedStreet)?.size === 0) {
            streetNumbers.delete(normalizedStreet);
          }
        });
      }));
    } else if (eventData.dataModelName == "streets") {
      const streets = (await Promise.all(
        eventData.objectIds.map(streetId => wmeSDK.DataModel.Streets.getById({ streetId }))
      )).filter(Boolean);
      streets.forEach(street => {
        if (street.name) {
          streetNames.delete(normalizeNepalStreetName(street.name).toLowerCase());
        }
      });
    } else if (eventData.dataModelName == "venues") {
      await rebuildRppNumbers();
      await wmeSDK.Map.redrawLayer({ layerName: LAYER_NAME });
    }
  };
  
  cleanup.addEvent(
    wmeSDK.Events.on({
      eventName: "wme-data-model-objects-removed",
      eventHandler: dataModelObjectsRemovedHandler
    })
  );

  cleanup.addEvent(
    wmeSDK.Events.on({
      eventName: "wme-data-model-objects-changed",
      eventHandler: async (eventData) => {
        if (eventData.dataModelName === "venues") {
          await rebuildRppNumbers();
          await wmeSDK.Map.redrawLayer({ layerName: LAYER_NAME });
        }
      }
    })
  );
  
  // Rebuilds streetNumbers and streetNames via WME SDK fetchHouseNumbers (no legacy W.model usage)
  async function rebuildStreetNumbers() {
    try {
      const [currentExtent, allSegments, allStreets] = await Promise.all([
        wmeSDK.Map.getMapExtent(),
        wmeSDK.DataModel.Segments.getAll(),
        wmeSDK.DataModel.Streets.getAll()
      ]);

      const streetMap = new Map();
      streetNames.clear();
      allStreets.forEach(street => {
        if (street?.name) {
          const normalized = normalizeNepalStreetName(street.name).toLowerCase();
          streetMap.set(street.id, normalized);
          streetNames.add(normalized);
        }
      });

      const extentPoly = turf.bboxPolygon(currentExtent);
      const viewportSegments = allSegments.filter(segment => {
        if (!segment?.geometry) return false;
        try {
          return turf.booleanIntersects(segment.geometry, extentPoly);
        } catch (e) {
          return false;
        }
      });

      const segmentMap = new Map(viewportSegments.map(seg => [seg.id, seg]));
      const segmentIds = viewportSegments.map(seg => seg.id);

      streetNumbers.clear();
      if (segmentIds.length === 0) {
        log('rebuildStreetNumbers: no segments in viewport');
        return;
      }

      const houseNumbers = await wmeSDK.DataModel.HouseNumbers.fetchHouseNumbers({ segmentIds });
      houseNumbers.forEach(hn => {
        if (!hn?.number) return;
        const segment = segmentMap.get(hn.segmentId);
        if (!segment) return;
        const streetIds = [segment.primaryStreetId, ...(segment.alternateStreetIds || [])].filter(Boolean);
        streetIds.forEach(streetId => {
          const streetName = streetMap.get(streetId);
          if (!streetName) return;
          if (!streetNumbers.has(streetName)) streetNumbers.set(streetName, new Set());
          streetNumbers.get(streetName).add(simplifyNumber(hn.number));
        });
      });
      log(`rebuildStreetNumbers: rebuilt with ${streetNumbers.size} streets from ${houseNumbers.length} house numbers`);
    } catch (error) {
      log('rebuildStreetNumbers error: ' + error);
    }
  }

  // Refreshes visible layer features to force opacity re-evaluation from current streetNumbers
  async function refreshLayerFeatures() {
    const currentExtent = await wmeSDK.Map.getMapExtent();
    const directory = Repository.getDirectory();
    // Directory already contains offset-applied coordinates (updated by updateLayer),
    // so do NOT apply offset again here to avoid double-offsetting.
    const visibleFeatures = Array.from(directory.values()).filter(feature => {
      const [lon, lat] = feature.geometry.coordinates;
      const inBounds = lon >= currentExtent[0] && lon <= currentExtent[2] &&
                       lat >= currentExtent[1] && lat <= currentExtent[3];
      return inBounds && !isFeatureHiddenByRppSetting(feature);
    });
    await wmeSDK.Map.removeAllFeaturesFromLayer({ layerName: LAYER_NAME });
    if (visibleFeatures.length > 0) {
      await wmeSDK.Map.addFeaturesToLayer({ layerName: LAYER_NAME, features: visibleFeatures });
      await applyClickThroughToAddedFeatures(visibleFeatures);
    }
  }

  // Resync when an existing house number's value is edited
  cleanup.addEvent(
    wmeSDK.Events.on({
      eventName: "wme-house-number-updated",
      eventHandler: async () => {
        log('wme-house-number-updated event - rebuilding streetNumbers via SDK and refreshing layer');
        await rebuildStreetNumbers();
        await refreshLayerFeatures();
      }
    })
  );

  // Add undo/redo event listener to refresh layer when actions are undone
  cleanup.addEvent(
    wmeSDK.Events.on({
      eventName: "wme-after-undo",
      eventHandler: async () => {
        log('wme-after-undo event - rebuilding streetNumbers & rppNumbers via SDK and refreshing layer');
        await Promise.all([rebuildStreetNumbers(), rebuildRppNumbers()]);
        await refreshLayerFeatures();
      }
    })
  );
  
  cleanup.addEvent(
    wmeSDK.Events.on({
      eventName: "wme-after-redo-clear",
      eventHandler: async () => {
        log('wme-after-redo-clear event - rebuilding streetNumbers & rppNumbers via SDK and refreshing layer');
        await Promise.all([rebuildStreetNumbers(), rebuildRppNumbers()]);
        await refreshLayerFeatures();
      }
    })
  );

  // After save, IDs change from temp to permanent which can desync streetNumbers / rppNumbers
  cleanup.addEvent(
    wmeSDK.Events.on({
      eventName: "wme-data-model-objects-saved",
      eventHandler: async (eventData) => {
        if (eventData.dataModelName === "segmentHouseNumbers") {
          log('segmentHouseNumbers saved - rebuilding streetNumbers via SDK');
          await rebuildStreetNumbers();
          await refreshLayerFeatures();
        } else if (eventData.dataModelName === "venues") {
          log('venues saved - rebuilding rppNumbers via SDK');
          await rebuildRppNumbers();
          await refreshLayerFeatures();
        }
      }
    })
  );

  // Register autocomplete shortcut once (defaults to null so user can assign it in WME Settings)
  await Shortcut.activate();

  // Populate initial streetNames & RPP index and update Places layer notice
  const initialStreets = await wmeSDK.DataModel.Streets.getAll();
  initialStreets.forEach(street => {
    if (street?.name) {
      streetNames.add(normalizeNepalStreetName(street.name).toLowerCase());
    }
  });
  await updatePlacesLayerNotice();
  await rebuildRppNumbers();

  await updateLayer();
}

let updateLayerSeq = 0;

async function updateLayer() {
  const seq = ++updateLayerSeq;
  const [houseNumbersVisible, zoomLevel, quickHNVisible] = await Promise.all([
    wmeSDK.Map.isLayerVisible({ layerName: "house_numbers" }),
    wmeSDK.Map.getZoomLevel(),
    wmeSDK.Map.isLayerVisible({ layerName: LAYER_NAME })
  ]);
  if (seq !== updateLayerSeq) return;
  
  if (debug) {
    log(`updateLayer called: zoom=${zoomLevel}, houseNumbers=${houseNumbersVisible}, quickHN=${quickHNVisible}, uploadedFeatures=${uploadedFileFeatures.length}`);
  }
  
  if (!layerEnabled || !houseNumbersVisible || zoomLevel < 19) {
    if (quickHNVisible) {
      await wmeSDK.Map.setLayerVisibility({ layerName: LAYER_NAME, visibility: false });
    }
    return;
  } else if (layerEnabled && houseNumbersVisible && zoomLevel >= 19) {
    if (!quickHNVisible) {
      await wmeSDK.Map.setLayerVisibility({ layerName: LAYER_NAME, visibility: true });
    }
  }
  
  Messages.show('loading');
  try {
    // Calculate expanded extent to account for offset when fetching data
    const currentExtent = await wmeSDK.Map.getMapExtent();
    if (seq !== updateLayerSeq) return;
    let expandedExtent = currentExtent;
    
    if (hnLayerOffset.x !== 0 || hnLayerOffset.y !== 0) {
      // Expand the extent to cover the offset area
      // Convert offset from meters to degrees (approximate)
      const metersPerDegree = 111320; // at equator
      const offsetLonDegrees = Math.abs(hnLayerOffset.x) / metersPerDegree;
      const offsetLatDegrees = Math.abs(hnLayerOffset.y) / metersPerDegree;
      
      expandedExtent = [
        currentExtent[0] - offsetLonDegrees,
        currentExtent[1] - offsetLatDegrees,
        currentExtent[2] + offsetLonDegrees,
        currentExtent[3] + offsetLatDegrees
      ];
      
      if (debug) {
        log(`Offset detected: X=${hnLayerOffset.x}m, Y=${hnLayerOffset.y}m`);
        log(`Expanded extent for data fetch to include offset areas`);
      }
    }
    
    const features = await Repository.getExtentData(expandedExtent);
    if (seq !== updateLayerSeq) return;

    // Always clear the layer first
    await wmeSDK.Map.removeAllFeaturesFromLayer({
      layerName: LAYER_NAME
    });
    
    // Apply offset to features before displaying
    const offsetFeatures = applyHNLayerOffset(features);
    
    // Update the directory with offset features so that when clicked on the map,
    // the feature retrieved will have the correct offset geometry
    const directory = Repository.getDirectory();
    offsetFeatures.forEach(feature => {
      directory.set(feature.id, feature);
    });
    
    // Filter to only show features within the current (non-expanded) extent after applying offset
    // and exclude already-added RPPs when "Hide already-added RPP circles" is enabled
    const visibleFeatures = offsetFeatures.filter(feature => {
      const [lon, lat] = feature.geometry.coordinates;
      const inBounds = lon >= currentExtent[0] && lon <= currentExtent[2] && 
                       lat >= currentExtent[1] && lat <= currentExtent[3];
      return inBounds && !isFeatureHiddenByRppSetting(feature);
    });
    
    // Then add new features if any exist
    if (visibleFeatures && visibleFeatures.length > 0) {
      await wmeSDK.Map.addFeaturesToLayer({
        layerName: LAYER_NAME,
        features: visibleFeatures
      });
      await applyClickThroughToAddedFeatures(visibleFeatures);
    }
    Messages.hide('autocomplete');
    // Pre-fill autocompleteFeatures
    if (selectedStreetNames.length > 0) {
      autocompleteFeatures = visibleFeatures.filter(feature => 
        feature.properties.street && 
        selectedStreetNames.includes(feature.properties.street.toLowerCase()) && 
        !isHouseNumberAlreadyAdded(feature) && 
        turf.booleanContains(turf.bboxPolygon(currentExtent), feature)
      );
      if (autocompleteFeatures.length > 0) {
        const displayKey = await Shortcut.getDisplayKey();
        const shortcutHint = displayKey
          ? `Autofill with ${displayKey}`
          : 'Assign a shortcut in WME Settings to autofill';
        let params = new Map([
          ['.qhni-number', autocompleteFeatures.length],
          ['.qhni-unit', autocompleteFeatures.length > 1 ? 'numbers' : 'number'],
          ['.qhni-shortcut', shortcutHint]
        ]);
        Messages.show('autocomplete', params);
      }
    } else {
      autocompleteFeatures = [];
    }
  } catch (error) {
    log('Error in updateLayer: ' + error);
  } finally {
    if (seq === updateLayerSeq) {
      Messages.hide('loading');
    }
  }
}

async function findNearestSegment(feature, matchName) {
  let streetIds = [];
  if (feature.properties.street) {
    const normalizedFeatureStreet = normalizeNepalStreetName(feature.properties.street).toLowerCase();
    const allStreets = await wmeSDK.DataModel.Streets.getAll();
    streetIds = allStreets.filter(street => {
      const normalizedSegmentStreet = normalizeNepalStreetName(street.name).toLowerCase();
      return normalizedSegmentStreet === normalizedFeatureStreet;
    }).map(street => street.id);
  }
  if (!matchName || streetIds.length > 0) {
    const allSegments = await wmeSDK.DataModel.Segments.getAll();
    const best = allSegments
      .filter(segment => !matchName || streetIds.includes(segment.primaryStreetId) || streetIds.some(streetId => segment.alternateStreetIds?.includes(streetId)))
      .reduce((current, contender) => {
        const distance = turf.pointToLineDistance(feature.geometry, contender.geometry);
        return current.distance < distance ? current : { segment: contender, distance };
      }, { segment: null, distance: Infinity });
    return best.segment;
  }
  return null;
}

/**
 * Check if a feature's house number exists in a given street->numbers Map
 */
function hasNumberInMap(numberMap, feature) {
  if (!feature?.properties?.number) {
    return false;
  }

  const simplifiedNumber = simplifyNumber(feature.properties.number);

  // If feature has a street name (attribute was selected during import),
  // only check if this specific street+number combo exists
  if (feature.properties.street && feature.properties.street.trim() !== '') {
    const normalizedStreet = normalizeNepalStreetName(feature.properties.street).toLowerCase();
    return numberMap.has(normalizedStreet) && numberMap.get(normalizedStreet).has(simplifiedNumber);
  }

  // If no street name (attribute not selected during import),
  // check if the number exists in ANY street
  for (const [, numbers] of numberMap.entries()) {
    if (numbers.has(simplifiedNumber)) {
      return true;
    }
  }

  return false;
}

/**
 * Check if a house number is already added to the map (as a segment HN or as an RPP)
 * @param {Object} feature - The feature to check
 * @returns {boolean} - True if house number is already added
 */
function isHouseNumberAlreadyAdded(feature) {
  if (hasNumberInMap(streetNumbers, feature)) {
    return true;
  }
  if (isRppDuplicateCheckEnabled() && hasNumberInMap(rppNumbers, feature)) {
    return true;
  }
  return false;
}

function simplifyNumber(number) {
  return number.replace(/[\/-]/, "_").toLowerCase();
}

function cleanupName(name) {
  const sanitizeChars = Object.entries({
    // EN DASH / HYPHEN (U+002D)
    '\u1806': '\u002D', // '᠆'
    '\u2010': '\u002D', // '‐'
    '\u2011': '\u002D', // '‑'
    '\u2012': '\u002D', // '‒'
    '\u2013': '\u002D', // '–'
    '\uFE58': '\u002D', // '﹘'
    '\uFE63': '\u002D', // '﹣'
    '\uFF0D': '\u002D', // '－'

    // SINGLE QUOTES (U+0027)
    '\u003C': '\u0027', // '<'
    '\u003E': '\u0027', // '>'
    '\u2018': '\u0027', // '‘'
    '\u2019': '\u0027', // '’'
    '\u201A': '\u0027', // '‚'
    '\u201B': '\u0027', // '‛'
    '\u2039': '\u0027', // '‹'
    '\u203A': '\u0027', // '›'
    '\u275B': '\u0027', // '❛'
    '\u275C': '\u0027', // '❜'
    '\u276E': '\u0027', // '❮'
    '\u276F': '\u0027', // '❯'
    '\uFF07': '\u0027', // '＇'
    '\u300C': '\u0027', // '「'
    '\u300D': '\u0027', // '」'

    // // DOUBLE QUOTES (U+0022)
    '\u00AB': '\u0022', // '«'
    '\u00BB': '\u0022', // '»'
    '\u201C': '\u0022', // '“'
    '\u201D': '\u0022', // '”'
    '\u201E': '\u0022', // '„'
    '\u201F': '\u0022', // '‟'
    '\u275D': '\u0022', // '❝'
    '\u275E': '\u0022', // '❞'
    '\u2E42': '\u0022', // '⹂'
    '\u301D': '\u0022', // '〝'
    '\u301E': '\u0022', // '〞'
    '\u301F': '\u0022', // '〟'
    '\uFF02': '\u0022', // '＂'
    '\u300E': '\u0022', // '『'
    '\u300F': '\u0022', // '』'
  });

  return sanitizeChars.reduce((acc, [char, stdChar]) => {
    return acc.replaceAll(char, stdChar);
  }, name.normalize());
}

// Normalize Nepal street names: Marg -> Marga, Street -> St, normalize whitespace
/*********************************************************************
 * normalizeNepalStreetName
 * 
 * Normalizes Nepal street names and common street suffixes for matching.
 * Performs the following transformations:
 * - Sanitizes special characters using cleanupName()
 * - Normalizes multiple whitespaces to single space
 * - Trims leading/trailing whitespace
 * - Replaces "Marg" with "Marga" (word boundary match)
 * - Normalizes street suffixes: Road->Rd, Street->St, Avenue->Ave, Boulevard->Blvd
 * 
 * @param {string} name - The street name to normalize
 * @returns {string} The normalized street name
 * 
 * @example
 * normalizeNepalStreetName("Prithvi Narayan  Marg") // Returns "Prithvi Narayan Marga"
 * normalizeNepalStreetName("Main Street") // Returns "Main St"
 * normalizeNepalStreetName("Main Road") // Returns "Main Rd"
 *************************************************************************/
function normalizeNepalStreetName(name) {
  return cleanupName(name)
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\bMarg\b/g, 'Marga')
    .replace(/\bRoad\b/gi, 'Rd') // Road -> Rd
    .replace(/\bSaraswoti\b/gi, 'Saraswati')
    .replace(/\bStreet\b/gi, 'St');    // Street -> St
}

function httpRequest(params, process) {
  return new Promise((resolve, reject) => {
    let defaultParams = {
      method: "GET",
      responseType: 'json',
      onload: response => resolve(process(response)),
      onerror: error => reject(error)
    };
    Object.keys(params).forEach(param => defaultParams[param] = params[param]);
    GM_xmlhttpRequest(defaultParams);
  });
}

function log(...args) {
  if (args.length === 1 && typeof args[0] === 'string') {
    console.log('%cWME Quick HN Importer for NP: %c' + args[0], 'color:#d97e00');
  } else {
    console.log('%cWME Quick HN Importer for NP:', ...args);
  }
}

  function scriptupdatemonitor() {
  if (WazeToastr?.Ready) {
    // Create and start the ScriptUpdateMonitor
    const updateMonitor = new WazeToastr.Alerts.ScriptUpdateMonitor(
      scriptName,
      scriptVersion,
      downloadUrl,
      GM_xmlhttpRequest
    );
    updateMonitor.start(2, true); // Check every 2 hours, check immediately

    // Show the update dialog for the current version
    WazeToastr.Interface.ShowScriptUpdate(scriptName, scriptVersion, updateMessage, downloadUrl, forumURL);
  } else {
    setTimeout(scriptupdatemonitor, 250);
  }
}
scriptupdatemonitor();
// Cleanup on page unload
  window.addEventListener('beforeunload', () => cleanup.all());
  
})();
  
  /* Changelog:
 Version 1.2.8.5: - 2026-12-27 (changes since v1.2.7.8)
- Migrated to WME SDK async mode (`mode: 'async'`) and fixed `wme-ready` startup race condition.
- Replaced legacy `W.model` usage in `rebuildStreetNumbers()` with pure-SDK `fetchHouseNumbers()` over viewport segments, and added `wme-house-number-updated` resync.
- Added full RPP (Residential Point Place) support:
  - HN / RPP / Auto add mode toggle in the sidebar and via a custom WME keyboard shortcut (applies to click-to-add and Autofill).
  - Auto mode detects plain/hyphenated numbers (`1`, `10`, `261-1`) as HNs and slash-separated numbers (`301/60-1`, `200/1`) as RPPs, with tooltip preview.
  - Snaps newly created RPP navigation/entry points to the nearest segment (including non-drivable segments) via Turf.js.
  - Added optional auto-lock rank (`L1`–`L6`, clamped to editor rank) for newly added RPPs.
  - Added RPP-only duplicate detection (`isResidential === true`), Residential Places sub-layer (`#layer-switcher-item_residential_places`) check with one-click enable button, and click-through transparent circles behind added RPPs (with optional "Hide already-added RPP circles" toggle, off by default).
- Added a WME Layer Switcher checkbox (`Quick HN importer for NP`) to toggle the script's layer easily.
- Redesigned sidebar panel, offset dialog, and attribute import modal using WME light/dark theme CSS tokens (`wme-ui`).
- Integrated `WME Key Codes` for shortcut binding and persistence (shortcuts default to unassigned `null` so users can configure their own in WME Settings).
- Updated KML/KMZ/GML/GPX/ZIP parser integrations (native `dropElevation` + `rfc7946Winding` in GeoKMLer v3, KMZ null-guard, multi-shapefile ZIP support in GeoSHPer).
- Fixed street name normalization consistency across `selectedStreetNames` and `streetNames`, and removed dead `Repository` grid scaffolding and unused code.
 Version 1.2.7.4: - 2026-02-17
- Added display of version number in script tab<br>
- Minor bug fixes<br>
  Version 1.2.7.2 - 2026-02-15
  - Adjusted the size of the circle appearing on the map based on the house number length
  Version 1.2.7.1 - 2026-02-15
  - Fixed an issue where the house number were added to the original location than the shifted location when the offset was applied.<br>
  Version 1.2.7 - 2026-02-15
  - Nepali text display added to house number hover tooltips.<br>
- For uploaded files: Select a "Nepali Name" attribute during import to display Nepali text on hover (optional).<br>
- For Metric House API data: Automatically displays Nepali street names from the API when hovering over features.<br>
- Nepali text is automatically converted from Preeti font to Unicode for proper display.<br>
- Hover format: Street Name - House Number followed by Nepali text on a new line.<br>
- House number layer can be shifted based on the given offset input. 
  Version 1.2.6.2 - 2026-02-14
  <strong>New in v1.2.6.2:</strong><br>
- Street name attribute is now optional when importing house number data.<br>
- Confirmation dialog for adding house numbers only appears if both street name and house number are selected.<br>
- House number validation improved: if street name is not selected, duplicate detection works across all streets.<br>
- Already-added house numbers are shown transparent, even when only the number matches.<br>
- Displayed house number layer boxes are now more compact.<br>
  Version 1.2.6 - 2026-02-14
  - Fixed 3D coordinate handling: Added stripZ() and stripZFromGeoJSON() functions to automatically remove elevation/Z coordinates from all geometries after file parsing. This resolves "Only 2D points are supported" errors when importing KML/KMZ files containing 3D coordinates (longitude, latitude, elevation). The fix ensures compatibility with turf.js operations that only support 2D points.
  - Enhanced attribute selection dialog: Improved UI to display sample feature data (first 5 features with all their properties) before import. Users can now see actual data values in a scrollable, formatted view, making it much easier to identify which attributes contain street names and house numbers, especially with unfamiliar data formats or non-English languages.
  Version 1.2.5.2 - 2024-06-13
  - Minor updates and improvements.
  Version 1.2.5 - 2024-06-12
  - Published to GreasyFork after final testing.
  Version 1.2.4 - 2024-06-12
  - Fixed critical bug where data loaded from IndexedDB would not display after page refresh. The Repository.clearAll() function was incorrectly clearing persistent data arrays during initialization, preventing restored features from appearing on the map. Data now properly persists across page reloads.
  Version 1.2.3 - 2024-06-12
  - Bump version to 1.2.3 and add support for loading Metric House (Lalitpur) data from geonep.com.np. Introduces persistent URL-sourced features (urlFeatures) with a new IndexedDB object store (DB version -> 3), including load/store/clear routines, DB validation and automatic recreation on corruption. Adds fetchMetricHouseData to request and normalize ward data, a toggleParsingMessage overlay, and extensive logging. Integrates urlFeatures into the Repository/display pipeline and UI: checkbox to enable/disable loading, enhanced status messages, combined file+URL counts, and cleanup behavior. Improves restore notifications and timing, updates layer refreshing, and enhances house-number addition flow (segment selection, confirmations, and missing-street handling). Various error handling and UX tweaks throughout.
  */
