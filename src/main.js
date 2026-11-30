import "../styles/index.css";
import "maplibre-gl/dist/maplibre-gl.css";
import { initLogger } from "./logger.js";
import { fetchEarthquakeReports } from "./parseReports.js";
import {
  loadAreaCodes,
  loadPrefectureCodes,
  loadBoundsData,
  loadCityNames,
  loadStationNames,
} from "./areaCodes.js";
import {
  initMap,
  isWebGL2Supported,
  showMapUnavailable,
  highlightObservations,
  fitBoundsToObservations,
  displayEpicenter,
  clearEpicenter,
  displayHomeMarker,
  clearHomeMarker,
  displayHomeLocationIntensity,
  displayHomeLocationDirectIntensity,
  hideHomeLocationIntensity,
  updateCityAreasVisibility,
  updateShakemapVisibility,
  clearShakemapHighlights,
  clearAllEpicenters,
  isShakemapVisible,
  isLpgmVisible,
  updateLpgmVisibility,
  paintCitiesMaxIntensity,
} from "./map.js";
import { eqdbIntensityToShindo } from "./constants.js";
import {
  addReportToSidebar,
  updateReportInSidebar,
  initAutoOpenToggle,
  getAutoOpenState,
  initCityAreasToggle,
  getCityAreasState,
  initLiveModeToggle,
  initHomeLocationSettings,
  getHomeLocation,
  initHomeIntensityToggle,
  getHomeIntensityState,
  updateSidebarLoading,
  updateSidebarLoadingPopup,
  hideSidebarLoadingPopup,
  showSidebarMessage,
  syncLiveModeToggleVisuals,
} from "./sidebarUI.js";
import { startLivePolling, stopLivePolling } from "./liveMode.js";
import { playReportAudio, seedReportAudioState } from "./audio.js";
import {
  handlePossibleEewReport,
  clearEewMapDisplay,
  updateHomeIntensityForActiveEews,
  getIsEewMapActive,
} from "./eew.js";
import { initExternalServices } from "./externalServices.js";
import { initHistoryController } from "./historyController.js";
import { loadIxac41Archive } from "./ixac41/archive.js";
import { initSettingsModal } from "./settingsManager.js";
import { initOnboarding } from "./onboarding.js";
import { initOverlayScrollbars } from "./overlayScrollbars.js";
import { initDebugOptions } from "./debugOptions.js";
import { initUpdateChecker } from "./updateChecker.js";
import { displayMapInfoBox, updateMapLegend, initCompactLegendToggle } from "./mapInfoBox.js";
import { isDesktop, desktopOpenUrl } from "./desktopBridge.js";
import { applyActiveColorPreset } from "./colorPresetsUI.js";

// In desktop apps (Tauri and Electron), external links launch in the system browser
if (isDesktop) {
  document.addEventListener("click", (e) => {
    const anchor = e.target.closest("a[href]");
    if (!anchor) return;
    const href = anchor.getAttribute("href");
    if (href && (href.startsWith("http://") || href.startsWith("https://"))) {
      e.preventDefault();
      desktopOpenUrl(href);
    }
  });
}

export { updateMapLegend };

/**
 * Shows the WebGL fallback and updates the surrounding UI state.
 * @param {string} [detail] - Optional technical detail from the browser.
 */
function _handleMapUnavailable(detail = "") {
  showMapUnavailable(detail);
  showSidebarMessage("Map unavailable — WebGL 2 is not supported");
}

/**
 * Main application bootstrap function.
 */
async function boot() {
  await initLogger();
  syncLiveModeToggleVisuals();

  // Apply saved color preset to INTENSITY_CONFIG / LPGM_CONFIG and update legend
  applyActiveColorPreset();

  // Use overlay scrollbars in Chromium/Electron so they do not reserve layout space
  initOverlayScrollbars();

  // Setup settings modal and color presets controls
  initSettingsModal();
  initCompactLegendToggle();
  initDebugOptions();
  initUpdateChecker();

  // Setup sidebar toggle button
  const sidebarToggleBtn = document.getElementById("sidebar-toggle-btn");
  const sidebar = document.getElementById("sidebar");
  const toggleArrow = sidebarToggleBtn?.querySelector(".toggle-arrow");
  if (sidebarToggleBtn) {
    sidebarToggleBtn.addEventListener("click", () => {
      sidebar.classList.toggle("hidden");
      sidebarToggleBtn.classList.toggle("closed");
      toggleArrow?.classList.toggle("rotated");
    });
  }

  const mapEl = document.getElementById("map");
  if (!mapEl) {
    console.error("[eq-viewer] Map element not found");
    return;
  }

  // MapLibre GL requires WebGL 2. Check up front so we can explain the problem
  // instead of leaving an empty map.
  if (!isWebGL2Supported()) {
    console.error("[eq-viewer] WebGL 2 is not available; the map cannot be initialised");
    _handleMapUnavailable();
    return;
  }

  // Load geographic and code data concurrently
  let areaCodes, prefectureCodes, cityNames, stationNames, featureBounds;
  try {
    [areaCodes, prefectureCodes, cityNames, stationNames, featureBounds] =
      await Promise.all([
        loadAreaCodes(),
        loadPrefectureCodes(),
        loadCityNames(),
        loadStationNames(),
        loadBoundsData(),
      ]);
  } catch (err) {
    console.error("[eq-viewer] Failed to load essential metadata:", err);
    return;
  }

  // Initialize MapLibre map instance
  let map;
  try {
    map = initMap(mapEl, areaCodes, cityNames, stationNames, getCityAreasState);
  } catch (err) {
    console.error("[eq-viewer] Failed to initialise the map:", err);
    _handleMapUnavailable(err?.statusMessage ?? "");
    return;
  }

  // Expose for later modules / debugging
  globalThis.__eqMap = map;
  globalThis.__areaCodes = areaCodes;
  globalThis.__prefectureCodes = prefectureCodes;
  globalThis.__cityNames = cityNames;

  // Handler for when an earthquake report is selected from sidebar
  let reportSelectTimer = null;
  const onReportSelect = (report) => {
    console.debug("[eq-viewer] Selected report:", report.eventId, report.hypocenterJa);
    console.debug("[eq-viewer] Map style loaded:", map.isStyleLoaded());

    if (reportSelectTimer) {
      clearTimeout(reportSelectTimer);
      reportSelectTimer = null;
    }

    clearEewMapDisplay();
    globalThis.__isPerCityModeActive = false;
    globalThis.__currentReport = report;
    clearAllEpicenters(map);

    clearShakemapHighlights(map);
    if (isShakemapVisible()) {
      updateShakemapVisibility(map, false);
    }

    if (isLpgmVisible()) {
      updateLpgmVisibility(map, false);
      updateMapLegend(false);
    }

    if (report.isFlashReport) {
      updateCityAreasVisibility(map, false);
    } else {
      updateCityAreasVisibility(map, getCityAreasState());
    }

    displayMapInfoBox(report, map);

    reportSelectTimer = setTimeout(() => {
      reportSelectTimer = null;
      if (globalThis.__isPerCityModeActive || globalThis.__currentReport !== report) {
        return;
      }
      try {
        highlightObservations(map, report.observations);

        requestAnimationFrame(() => {
          try {
            const isDistant = !!(
              report.isDistantEarthquake ||
              report.headTitle?.includes("遠地地震に関する情報") ||
              report.title?.includes("遠地地震に関する情報") ||
              report.ttl?.includes("遠地地震に関する情報")
            );
            const zoom = isDistant ? 4.5 : 7.5;
            const boundsFitted = fitBoundsToObservations(
              map,
              report.observations,
              featureBounds,
              report.isFlashReport ? false : getCityAreasState(),
              report.maxIntensity,
              report.coordinates,
              zoom,
            );

            if (report.coordinates) {
              displayEpicenter(map, report.coordinates);
              if (!boundsFitted) {
                map.flyTo({
                  center: [report.coordinates.longitude, report.coordinates.latitude],
                  zoom: isDistant ? 4.5 : 6,
                  essential: true,
                });
              }
            } else {
              clearEpicenter(map);
            }

            if (getHomeIntensityState()) {
              const homeLocation = getHomeLocation();
              if (homeLocation.cityCode && report.observations) {
                displayHomeLocationIntensity(homeLocation.cityCode, report.observations, cityNames);
              }
            } else {
              hideHomeLocationIntensity();
            }
          } catch (err) {
            console.error("[eq-viewer] Error in map camera update:", err);
          }
        });
      } catch (err) {
        console.error("[eq-viewer] Error in map highlight update:", err);
      }
    }, 50);
  };

  if (typeof window !== "undefined") {
    window.addEventListener("ixac41-mesh-available", (event) => {
      const active = globalThis.__currentReport;
      const eventIds = event.detail?.eventIds;
      if (active && Array.isArray(eventIds) && eventIds.includes(active.eventId)) {
        onReportSelect(active);
      }
    });
  }

  // Initialize History tab controller
  initHistoryController({
    map,
    areaCodes,
    cityNames,
    prefectureCodes,
    featureBounds,
    onReportSelect,
  });

  // Initialize auto-open toggle
  initAutoOpenToggle((isEnabled) => {
    console.debug("[eq-viewer] Auto-open:", isEnabled ? "enabled" : "disabled");
  });

  // Initialize city areas toggle
  initCityAreasToggle((isEnabled) => {
    console.debug("[eq-viewer] City areas:", isEnabled ? "enabled" : "disabled");
    if (globalThis.__currentReport?.isFlashReport) return;

    updateCityAreasVisibility(map, isEnabled);

    if (globalThis.__currentReport) {
      setTimeout(() => {
        if (!map.isStyleLoaded()) return;
        highlightObservations(map, globalThis.__currentReport.observations);
      }, 50);
    } else if (globalThis.__isPerCityModeActive && globalThis.__perCityMunicipalities) {
      if (isEnabled) {
        setTimeout(() => {
          if (!map.isStyleLoaded()) return;
          paintCitiesMaxIntensity(map, globalThis.__perCityMunicipalities);
        }, 50);
      }
    }
  });

  // Initialize home location settings
  initHomeLocationSettings(prefectureCodes, cityNames, (homeLocation) => {
    console.debug("[eq-viewer] Home location updated:", homeLocation);

    if (homeLocation.showMarker) {
      displayHomeMarker(map, homeLocation.cityCode, featureBounds);
    } else {
      clearHomeMarker(map);
    }

    const activeItem = document.querySelector(".eq-item.active");
    if (activeItem) {
      const activeReport = globalThis.__currentReport;
      if (activeReport && getHomeIntensityState()) {
        displayHomeLocationIntensity(homeLocation.cityCode, activeReport.observations, cityNames);
      } else {
        hideHomeLocationIntensity();
      }
    } else if (globalThis.__isPerCityModeActive && globalThis.__perCityMunicipalities) {
      if (homeLocation.cityCode) {
        const homeCodeStr = String(homeLocation.cityCode).padStart(7, "0");
        const homeRecord = globalThis.__perCityMunicipalities.find(
          (c) => String(c.city_code).padStart(7, "0") === homeCodeStr
        );
        const homeMaxInt = homeRecord ? (eqdbIntensityToShindo(homeRecord.max_intensity) || "0") : "0";
        displayHomeLocationDirectIntensity(homeLocation.cityCode, homeMaxInt, cityNames);
      } else {
        hideHomeLocationIntensity();
      }
    } else if (getIsEewMapActive() && getHomeIntensityState()) {
      updateHomeIntensityForActiveEews();
    }
  });

  // Initialize home intensity toggle
  initHomeIntensityToggle((isEnabled) => {
    console.debug("[eq-viewer] Home intensity:", isEnabled ? "enabled" : "disabled");

    const activeItem = document.querySelector(".eq-item.active");
    if (!isEnabled) {
      hideHomeLocationIntensity();
      return;
    }

    if (activeItem) {
      const activeReport = globalThis.__currentReport;
      if (activeReport) {
        const homeLocation = getHomeLocation();
        if (homeLocation.cityCode) {
          displayHomeLocationIntensity(homeLocation.cityCode, activeReport.observations, cityNames);
        }
      }
    } else if (globalThis.__isPerCityModeActive && globalThis.__perCityMunicipalities) {
      const homeLocation = getHomeLocation();
      if (homeLocation?.cityCode) {
        const homeCodeStr = String(homeLocation.cityCode).padStart(7, "0");
        const homeRecord = globalThis.__perCityMunicipalities.find(
          (c) => String(c.city_code).padStart(7, "0") === homeCodeStr
        );
        const homeMaxInt = homeRecord ? (eqdbIntensityToShindo(homeRecord.max_intensity) || "0") : "0";
        displayHomeLocationDirectIntensity(homeLocation.cityCode, homeMaxInt, cityNames);
      }
    } else if (getIsEewMapActive()) {
      updateHomeIntensityForActiveEews();
    }
  });

  // Display initial home marker if enabled
  const initialHomeLocation = getHomeLocation();
  if (initialHomeLocation.showMarker) {
    displayHomeMarker(map, initialHomeLocation.cityCode, featureBounds);
  }

  // Initialize external services (EEW and earthquake report providers)
  initExternalServices(map, featureBounds, cityNames, areaCodes);

  // Show the first-run onboarding dialog once the app is ready to apply its
  // display-mode and external-service choices.
  initOnboarding();

  // Fetch initial reports
  updateSidebarLoading(0, "...");
  updateSidebarLoadingPopup(0, "...");

  try {
    let initialAutoOpenTriggered = false;
    const reports = await fetchEarthquakeReports(
      areaCodes,
      (report) => {
        addReportToSidebar(report, onReportSelect);

        if (!initialAutoOpenTriggered && getAutoOpenState()) {
          initialAutoOpenTriggered = true;
          const item = document.querySelector(`[data-event-id="${report.eventId}"]`);
          if (item) item.click();
        }
      },
      (processed, total) => {
        updateSidebarLoadingPopup(processed, total);
      },
    );

    hideSidebarLoadingPopup();

    for (const report of reports) {
      seedReportAudioState(report);
    }

    // The IXAC41 archive is independent of external services configuration and
    // is loaded once, after the initial report list is complete.
    loadIxac41Archive().catch(() => {});

    // Initialize live mode
    initLiveModeToggle((isEnabled) => {
      if (isEnabled) {
        console.info("[eq-viewer] Live mode enabled");
        let mostRecentNewReport = null;

        startLivePolling(
          areaCodes,
          {
            onNewEntry: (entry, report) => {
              console.info("[eq-viewer] New entry:", report.eventId);

              playReportAudio(entry, report);

              const added = addReportToSidebar(report, onReportSelect);
              if (added) {
                if (report.coordinates) {
                  displayEpicenter(map, report.coordinates);
                }

                if (!mostRecentNewReport || report.feedRdt >= mostRecentNewReport.feedRdt) {
                  mostRecentNewReport = report;
                }

                const eewCheck = handlePossibleEewReport(report);
                const shouldAutoOpen = Boolean(
                  getAutoOpenState() && eewCheck !== false && mostRecentNewReport,
                );

                if (shouldAutoOpen) {
                  const targetReport = mostRecentNewReport || report;
                  console.debug("[eq-viewer] Auto-opening report:", targetReport.eventId);
                  const item = document.querySelector(`[data-event-id="${targetReport.eventId}"]`);
                  if (item) {
                    item.classList.remove("active");
                    item.click();
                  }
                }
              }
            },
            onUpdatedEntry: (entry, report) => {
              console.info("[eq-viewer] Updated entry:", report.eventId);

              playReportAudio(entry, report);

              const updated = updateReportInSidebar(report, onReportSelect);
              if (updated) {
                const activeItem = document.querySelector(".eq-item.active");
                if (activeItem && activeItem.dataset.eventId === report.eventId) {
                  console.debug("[eq-viewer] Reloading active report on map");
                  onReportSelect(report);
                }
              }
            },
            onReportMetadataUpdate: ({ eventId }) => {
              const active = globalThis.__currentReport;
              if (active && active.eventId === eventId) {
                onReportSelect(active);
              }
            },
            onError: (err) => {
              console.warn("[eq-viewer] Live polling error:", err);
            },
          },
          reports,
        );
      } else {
        console.info("[eq-viewer] Live mode disabled");
        stopLivePolling();
      }
    });
  } catch (err) {
    console.error("[eq-viewer] Failed to fetch initial reports:", err);
    hideSidebarLoadingPopup();
  }
}

try {
  await boot();
} catch (err) {
  console.error(err);
}
