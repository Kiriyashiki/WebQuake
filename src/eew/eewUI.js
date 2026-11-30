import { eewState } from "./state.js";
import { formatTimeJSTWithSeconds, INTENSITY_CONFIG, LPGM_CONFIG } from "../constants.js";
import { renderIntensityBadge, getIntensityBadgeHtml } from "../intensityBadge.js";
import { createRubyHtml } from "../areaCodes.js";
import {
  getEewSourceProvider,
  formatEewDepth,
  isPlumEew,
  isLevelMethodEew,
  isWarningEew,
} from "../externalProviders.js";
import {
  mergeForecasts,
  getIntVal,
  cityForecastMap,
  isOverIntensity,
  resolveForecastIntensity,
} from "./physics.js";
import { updateMapForEew, clearEewMapDisplay } from "./eewMap.js";
import { collectWarningAreaCodes } from "./warningAreas.js";
import {
  updateCityAreasVisibility,
  highlightObservations,
  hideHomeLocationIntensity,
} from "../map.js";
import { getCityAreasState, getHomeIntensityState, getHomeLocation } from "../sidebarUI.js";
import { invalidateObservationsList } from "../observationsList.js";
import { stopWaveAnimation, updateWaves } from "./waveAnimation.js";

/**
 * Updates the home location intensity display for all active EEWs.
 */
export function updateHomeIntensityForActiveEews() {
  if (!getHomeIntensityState()) {
    hideHomeLocationIntensity();
    return;
  }

  if (!eewState.isEewMapActive || eewState.activeEews.size === 0) {
    hideHomeLocationIntensity();
    return;
  }

  if (document.querySelector(".eq-item.active")) {
    return;
  }

  const activeEewList = Array.from(eewState.activeEews.values()).filter((e) => !e.isCancelled);
  const homeLocation = getHomeLocation();
  const homeCityCode =
    homeLocation?.cityCode ||
    (typeof localStorage !== "undefined" ? localStorage.getItem("home-city") : null);

  if (!homeCityCode) {
    hideHomeLocationIntensity();
    return;
  }

  const provider = getEewSourceProvider();
  const isHomeSyncOn = Boolean(provider?.supportsHomeSync && provider.getHomeSync());

  const warningAreaCodes = new Set(collectWarningAreaCodes(activeEewList));
  const homeForecastAreaCode = cityForecastMap?.get(homeCityCode);
  const homeIsInWarningArea =
    homeForecastAreaCode != null &&
    warningAreaCodes.has(Number.parseInt(homeForecastAreaCode, 10));

  if (isHomeSyncOn) {
    let maxIntVal = -1;
    let maxIntStr = null;

    for (const eew of activeEewList) {
      const pointForecast = eew.msg?.pointForecast;
      const intStr = pointForecast?.intensity?.int;
      if (intStr != null) {
        const val = getIntVal(intStr);
        if (val > maxIntVal) {
          maxIntVal = val;
          maxIntStr = intStr;
        }
      }
    }

    updateEewHomeLocationDisplay(homeCityCode, maxIntStr, homeIsInWarningArea);
  } else {
    const mergedForecast = mergeForecasts(activeEewList);
    const homeAreaCodeStr = cityForecastMap?.get(homeCityCode);
    if (homeAreaCodeStr) {
      const forecastArea = mergedForecast.find((f) => f.Code === Number.parseInt(homeAreaCodeStr));
      const forecastInt = forecastArea ? resolveForecastIntensity(forecastArea) : null;
      updateEewHomeLocationDisplay(homeCityCode, forecastInt || null, homeIsInWarningArea);
    } else {
      updateEewHomeLocationDisplay(homeCityCode, null, homeIsInWarningArea);
    }
  }
}

// Hook into shared state for phase 3 map callbacks
eewState.updateHomeIntensity = updateHomeIntensityForActiveEews;

export function updateEewHomeLocationDisplay(cityCode, intensityStr, isInWarningArea = false) {
  const display = document.getElementById("home-intensity-display");
  if (!display) return;

  const cityInfo = eewState.cityNames?.get(cityCode) || { ja: "不明", en: "Unknown" };

  display.querySelector(".tooltip-ja").textContent = cityInfo.ja;
  display.querySelector(".tooltip-en").textContent = cityInfo.en;

  const intensityContainer = display.querySelector(".tooltip-intensity-container");

  const hasIntensity = Boolean(
    intensityStr &&
    intensityStr !== "0" &&
    !isOverIntensity(intensityStr) &&
    intensityStr !== "不明" &&
    INTENSITY_CONFIG[intensityStr],
  );
  const displayIntensity = hasIntensity ? intensityStr : "0";
  const config = INTENSITY_CONFIG[displayIntensity] || INTENSITY_CONFIG[0];

  if (intensityContainer) {
    renderIntensityBadge(intensityContainer, displayIntensity, {
      title: hasIntensity ? `Forecasted Intensity: ${intensityStr}` : undefined,
    });
    intensityContainer.classList.remove("hidden");
  }

  display.style.borderTopColor = config.color;
  display.querySelector(".tooltip-code").style.color = config.color;

  display.classList.toggle("eew-warning-home", isInWarningArea);
  display.classList.remove("hidden");
}

export function updateEewUI(isNewEew = false) {
  console.debug(`[eq-viewer-eew] updateEewUI: START (isNewEew=${isNewEew})`);
  if (eewState.activeEews.size === 0) {
    console.debug("[eq-viewer-eew] updateEewUI: no active EEWs, cleaning up");
    clearEewMapDisplay();
    stopWaveAnimation();

    // Restore city/area layer visibility to user's preference
    // (updateMapForEew forced it off while EEWs were active)
    if (eewState.mapInstance) {
      updateCityAreasVisibility(eewState.mapInstance, getCityAreasState());
    }

    // Remove UI
    const container = document.getElementById("eew-list-container");
    if (container) {
      container.innerHTML = "";
      container.classList.add("hidden");
    }

    if (eewState.carouselTimer) {
      clearInterval(eewState.carouselTimer);
      eewState.carouselTimer = null;
    }

    // Resume normal report
    const activeItem = document.querySelector(".eq-item.active");
    if (activeItem) {
      activeItem.click();
    } else if (eewState.previousReport) {
      const el = document.querySelector(`[data-event-id="${eewState.previousReport.eventId}"]`);
      if (el) el.click();
      else {
        const firstEl = document.querySelector(".eq-item");
        if (firstEl) firstEl.click();
      }
    } else {
      const firstEl = document.querySelector(".eq-item");
      if (firstEl) firstEl.click();
    }

    // Force cleanup if nothing was clicked
    setTimeout(() => {
      const stillActive = document.querySelector(".eq-item.active");
      const infoBox = document.getElementById("map-info-box");
      if (infoBox && !stillActive) infoBox.classList.add("hidden");

      if (!stillActive && eewState.mapInstance) {
        highlightObservations(eewState.mapInstance, []);
      }
    }, 50);

    return;
  }

  // Filter active and sort by order received
  const eews = Array.from(eewState.activeEews.values()).sort((a, b) => a.receivedAt - b.receivedAt);

  // Store previous report and switch map to EEW if a brand new EEW arrived
  if (isNewEew) {
    console.debug("[eq-viewer-eew] updateEewUI: handling brand new EEW");
    eewState.isEewMapActive = true;
    const currentActive = document.querySelector(".eq-item.active");
    if (currentActive?.closest("#eq-list") || currentActive?.closest("#history-list")) {
      eewState.previousReport = globalThis.__currentReport;
      currentActive.classList.remove("active"); // Deactivate normal report in list
    }
  }

  // Render list entry container
  const container = document.getElementById("eew-list-container");
  container.classList.remove("hidden");

  if (!eewState.carouselTimer && eews.length > 1) {
    eewState.carouselTimer = setInterval(() => {
      eewState.carouselIndex = (eewState.carouselIndex + 1) % eewState.activeEews.size;
      renderCurrentEew();
    }, 4000);
  } else if (eews.length <= 1) {
    if (eewState.carouselTimer) {
      clearInterval(eewState.carouselTimer);
      eewState.carouselTimer = null;
    }
    eewState.carouselIndex = 0;
  }

  if (eewState.carouselIndex >= eews.length) eewState.carouselIndex = 0;

  console.debug("[eq-viewer-eew] updateEewUI: rendering current EEW");
  renderCurrentEew();
}

export function renderCurrentEew() {
  const eews = Array.from(eewState.activeEews.values()).sort((a, b) => a.receivedAt - b.receivedAt);
  if (eews.length === 0) return;

  const currentEew = eews[eewState.carouselIndex];
  const msg = currentEew.msg;
  const isCancelled = currentEew.isCancelled;
  const isWarning = Boolean(currentEew.isWarning || isWarningEew(msg));
  const isPlum = isPlumEew(msg);
  const isLevelMethod = isLevelMethodEew(msg);
  const isLowAccuracy = Boolean(msg.isLowAccuracy);
  const isTest = Boolean(currentEew.isTest || msg.isTest || msg.Flag?.is_training);
  const providerName = currentEew.providerName || getEewSourceProvider()?.name;

  let hypoCodeNum = Number.parseInt(msg.Hypocenter?.Code);
  if ((!hypoCodeNum || Number.isNaN(hypoCodeNum)) && msg.Hypocenter?.Name && eewState.areaCodes) {
    for (const [code, info] of eewState.areaCodes.entries()) {
      if (info.ja === msg.Hypocenter.Name) {
        hypoCodeNum = code;
        if (msg.Hypocenter) msg.Hypocenter.Code = code;
        break;
      }
    }
  }
  const hypoInfo = eewState.areaCodes
    ? eewState.areaCodes.get(hypoCodeNum) || { ja: msg.Hypocenter.Name, en: "Unknown", kana: "" }
    : { ja: msg.Hypocenter.Name, en: "Unknown", kana: "" };

  let labelColor = "#f39c12";
  if (isCancelled) {
    labelColor = "#7f8c8d";
  } else if (isWarning) {
    labelColor = "#e84c3d";
  } else if (isLowAccuracy) {
    labelColor = "#1e6ee6";
  }

  let labelText = "EEW (Forecast) • 緊急地震速報（予報）";
  if (isCancelled) {
    labelText = "Cancelled • キャンセル";
  } else if (isWarning) {
    labelText = "EEW (Warning) • 緊急地震速報（警報）";
  }

  // Render the list entry
  const container = document.getElementById("eew-list-container");
  let listHtml = `
    <div class="eew-list-item" style="border-top: 4px solid ${labelColor};">
      <div class="eew-list-header" style="color: ${labelColor}; font-weight: bold; font-size: 12px; margin-bottom: 4px;">
         ${eews.length > 1 ? `[${eewState.carouselIndex + 1}/${eews.length}] ` : ""}${labelText}
      </div>
      <div class="eq-content">
        <div class="eq-left">
          <div class="eq-location-ja">${hypoInfo.ja}</div>
          <div class="eq-location-en">${hypoInfo.en}</div>
          <div class="eq-footer">
            <div class="eq-mag">
              <span class="eq-mag-label">M</span>
              ${isPlum || isLevelMethod ? "--" : msg.Magnitude || "--"}
            </div>
            <div class="eq-depth">
              ${isPlum || isLevelMethod ? "--" : formatEewDepth(msg.Hypocenter?.Depth)}
            </div>
            <div class="eq-time">${formatTimeJSTWithSeconds(new Date(msg.OriginDateTime).getTime())}</div>
          </div>
        </div>
        <div class="eq-intensity-container">
          ${getIntensityBadgeHtml(msg.Intensity)}
        </div>
      </div>
    </div>
  `;
  container.innerHTML = listHtml;

  const listItem = container.querySelector(".eew-list-item");
  if (listItem) {
    listItem.addEventListener("click", () => {
      console.debug("[eq-viewer-eew] EEW list item clicked");
      // If a normal report was clicked, it becomes active. Deactivate it.
      const currentActive = document.querySelector(".eq-item.active");
      if (currentActive) {
        currentActive.classList.remove("active");
      }
      globalThis.__currentReport = null;
      eewState.isEewMapActive = true;
      if (eewState.mapInteractionTimeout) {
        clearTimeout(eewState.mapInteractionTimeout);
        eewState.mapInteractionTimeout = null;
      }
      eewState.isUserInteractingWithMap = false;
      renderEewInfoBox(
        msg,
        isCancelled,
        isWarning,
        isPlum,
        eews.length,
        eewState.carouselIndex + 1,
        providerName,
      );
      updateMapForEew();

      const testBanner = document.getElementById("eew-test-banner");
      if (testBanner) {
        if (isTest) {
          testBanner.classList.remove("hidden");
        } else {
          testBanner.classList.add("hidden");
        }
      }

      // Defer wave updates to avoid synchronous source operations right after layout changes
      setTimeout(updateWaves, 50);
    });
  }

  // Render info box and map only if EEW is active and no normal report is currently active
  const currentActive = document.querySelector(".eq-item.active");
  const testBanner = document.getElementById("eew-test-banner");
  if (testBanner) {
    if (isTest && eewState.isEewMapActive && !currentActive) {
      testBanner.classList.remove("hidden");
    } else {
      testBanner.classList.add("hidden");
    }
  }

  if (eewState.isEewMapActive && !currentActive) {
    console.debug("[eq-viewer-eew] renderCurrentEew: rendering info box");
    renderEewInfoBox(
      msg,
      isCancelled,
      isWarning,
      isPlum,
      eews.length,
      eewState.carouselIndex + 1,
      providerName,
    );
    console.debug("[eq-viewer-eew] renderCurrentEew: updating map for EEW");
    updateMapForEew();
  }
}

export function renderEewInfoBox(
  msg,
  isCancelled,
  isWarning,
  isPlum,
  totalCount,
  currentIndex,
  providerName,
) {
  const infoBox = document.getElementById("map-info-box");
  if (!infoBox) return;
  infoBox.classList.remove("hidden");

  const mapTogglesWrapper = infoBox.querySelector(".map-toggles-wrapper");
  if (mapTogglesWrapper) mapTogglesWrapper.classList.add("hidden");

  const lpgmRow = infoBox.querySelector(".info-box-lpgm-row");
  const locationJa = infoBox.querySelector(".info-box-location-ja");
  const locationEn = infoBox.querySelector(".info-box-location-en");
  const flashBadge = infoBox.querySelector(".info-box-flash-badge");
  const intensityContainer = infoBox.querySelector(".info-box-intensity-container");
  const magnitude = infoBox.querySelector(".info-magnitude");
  const depth = infoBox.querySelector(".info-depth");
  const coordinates = infoBox.querySelector(".info-coordinates");
  const timeEl = infoBox.querySelector(".info-time");

  const volcanoRow = infoBox.querySelector(".info-box-volcano-row");
  if (volcanoRow) volcanoRow.classList.add("hidden");
  const magRow =
    infoBox.querySelector(".info-box-magnitude-row") || magnitude?.closest(".info-box-row");
  if (magRow) magRow.classList.remove("hidden");
  const depthRow = infoBox.querySelector(".info-box-depth-row") || depth?.closest(".info-box-row");
  if (depthRow) depthRow.classList.remove("hidden");

  const isLowAccuracy = Boolean(msg.isLowAccuracy);
  let labelColor = "#f39c12";
  if (isCancelled) {
    labelColor = "#7f8c8d";
  } else if (isWarning) {
    labelColor = "#e84c3d";
  } else if (isLowAccuracy) {
    labelColor = "#1e6ee6";
  }

  let labelText = "EEW (Forecast)";
  if (isCancelled) {
    labelText = "Cancelled";
  } else if (isWarning) {
    labelText = "EEW (Warning)";
  }
  if (totalCount > 1) labelText = `[${currentIndex}/${totalCount}] ` + labelText;

  let hypoCodeNum = Number.parseInt(msg.Hypocenter?.Code);
  if ((!hypoCodeNum || Number.isNaN(hypoCodeNum)) && msg.Hypocenter?.Name && eewState.areaCodes) {
    for (const [code, info] of eewState.areaCodes.entries()) {
      if (info.ja === msg.Hypocenter.Name) {
        hypoCodeNum = code;
        if (msg.Hypocenter) msg.Hypocenter.Code = code;
        break;
      }
    }
  }
  const hypoInfo = eewState.areaCodes
    ? eewState.areaCodes.get(hypoCodeNum) || { ja: msg.Hypocenter.Name, en: "Unknown", kana: "" }
    : { ja: msg.Hypocenter.Name, en: "Unknown", kana: "" };

  locationJa.innerHTML = createRubyHtml(hypoInfo.ja, hypoInfo.kana) || msg.Hypocenter.Name;
  locationEn.textContent = hypoInfo.en;

  if (flashBadge) {
    flashBadge.classList.remove("hidden");
    flashBadge.style.backgroundColor = labelColor + "33";
    flashBadge.style.borderColor = labelColor;
    flashBadge.querySelector(".flash-badge-text").textContent = labelText;
    flashBadge.querySelector(".flash-badge-text").style.color = labelColor;
  }

  if (intensityContainer) {
    const hasIntensity = Boolean(
      msg.Intensity &&
      msg.Intensity !== "不明" &&
      msg.Intensity !== "0" &&
      INTENSITY_CONFIG[msg.Intensity],
    );
    renderIntensityBadge(intensityContainer, hasIntensity ? msg.Intensity : "0", {
      title: hasIntensity ? `Intensity: ${msg.Intensity}` : undefined,
    });
  }

  const isPlumMethod = isPlum !== undefined ? Boolean(isPlum) : isPlumEew(msg);
  const isLevelMethod = isLevelMethodEew(msg);
  const hasAssumedHypocenter = isPlumMethod || isLevelMethod;

  magnitude.textContent = hasAssumedHypocenter ? "--" : `M ${msg.Magnitude}`;
  depth.textContent = hasAssumedHypocenter ? "--" : formatEewDepth(msg.Hypocenter?.Depth);

  if (isPlumMethod) {
    const coordsLabel = coordinates.previousElementSibling;
    if (coordsLabel) coordsLabel.textContent = "PLUM method • PLUM法による仮定震源要素";
    coordinates.textContent = "";
  } else if (isLevelMethod) {
    const coordsLabel = coordinates.previousElementSibling;
    if (coordsLabel) coordsLabel.textContent = "Level method • レベル法による仮定震源要素";
    coordinates.textContent = "";
  } else if (msg.Hypocenter?.Coordinate) {
    const coordsLabel = coordinates.previousElementSibling;
    if (coordsLabel) coordsLabel.textContent = "Coordinates • 北緯東経";
    const [lon, lat] = msg.Hypocenter.Coordinate;
    coordinates.textContent = `${lat.toFixed(1)} ; ${lon.toFixed(1)}`;
  } else {
    const coordsLabel = coordinates.previousElementSibling;
    if (coordsLabel) coordsLabel.textContent = "Coordinates • 北緯東経";
    coordinates.textContent = "--";
  }

  if (timeEl) {
    timeEl.textContent = formatTimeJSTWithSeconds(new Date(msg.OriginDateTime).getTime());
  }

  const lpgmValue = infoBox.querySelector(".info-lpgm");
  if (lpgmRow && lpgmValue) {
    if (msg.maxLgInt) {
      let maxLg = msg.maxLgInt;
      lpgmValue.textContent = `CLASS ${maxLg}`;
      if (typeof maxLg === "string") {
        maxLg = Number.parseInt(maxLg);
      }
      const lpgmConfig = LPGM_CONFIG[maxLg];
      if (lpgmConfig) {
        lpgmValue.style.backgroundColor = lpgmConfig.color;
        lpgmValue.style.color = lpgmConfig.fontColor;
        lpgmValue.style.padding = "2px 6px";
        lpgmValue.style.borderRadius = "4px";
      }
      lpgmRow.classList.remove("hidden");
    } else {
      lpgmRow.classList.add("hidden");
      lpgmValue.textContent = "";
      lpgmValue.style.backgroundColor = "";
    }
  }

  // Set Serial and Final under intensity image
  const serialEl = infoBox.querySelector(".info-box-eew-serial");
  if (serialEl) {
    const isFinal = Boolean(msg.Flag?.is_final);
    const serialNum = msg.Serial ?? "";
    let serialText = "";
    if (serialNum) {
      serialText = `#${serialNum}${isFinal ? " Final" : ""}`;
    } else if (isFinal) {
      serialText = "Final";
    }
    serialEl.textContent = serialText;
    serialEl.classList.remove("hidden");
  }

  const detailsContainer = infoBox.querySelector(".info-box-details");
  const oldSerialRow = detailsContainer?.querySelector(".eew-serial-row");
  if (oldSerialRow) oldSerialRow.remove();

  // Add Extra row for Source
  let sourceRow = detailsContainer.querySelector(".eew-source-row");
  if (!sourceRow) {
    sourceRow = document.createElement("div");
    sourceRow.className = "info-box-row eew-source-row";
    detailsContainer.appendChild(sourceRow);
  }
  sourceRow.innerHTML = `
    <span class="info-label">Source • 受信元</span>
    <span class="info-value mono">${providerName}</span>
  `;

  // Forecast Observations
  const obsHeaderLabel = infoBox.querySelector(".observations-list-label");
  if (obsHeaderLabel) obsHeaderLabel.textContent = "Forecast • 予想";

  const observationsContainer = infoBox.querySelector("#observations-list-container");
  if (observationsContainer) {
    invalidateObservationsList(observationsContainer);
    observationsContainer.innerHTML = "";

    let disclaimer = observationsContainer.querySelector(".eew-forecast-disclaimer");
    if (!disclaimer) {
      disclaimer = document.createElement("div");
      disclaimer.className = "eew-forecast-disclaimer";
      disclaimer.style.cssText =
        "font-size: 11px; color: var(--text-dim); text-align: center; padding: 2px; background: rgba(0,0,0,0.2); border-radius: 4px;";
      disclaimer.textContent = "Estimated intensities • 予想震度";
      observationsContainer.appendChild(disclaimer);
    }

    // Group and sort Forecast
    if (msg.Forecast && msg.Forecast.length > 0) {
      const mergedForecast = mergeForecasts(Array.from(eewState.activeEews.values()));

      const forecastByInt = {};
      for (const f of mergedForecast) {
        const intStr = resolveForecastIntensity(f);
        if (!intStr) continue;
        if (!forecastByInt[intStr]) forecastByInt[intStr] = [];
        forecastByInt[intStr].push(f);
      }

      const sortedInts = Object.keys(forecastByInt).sort((a, b) => {
        const getVal = (v) => {
          if (v === "7") return 70;
          if (v === "6+") return 65;
          if (v === "6-") return 60;
          if (v === "5+") return 55;
          if (v === "5-") return 50;
          return Number.parseInt(v) * 10;
        };
        return getVal(b) - getVal(a);
      });

      for (const intStr of sortedInts) {
        const config = INTENSITY_CONFIG[intStr] || INTENSITY_CONFIG["1"];

        const section = document.createElement("div");
        section.className = "observations-intensity-section";

        const header = document.createElement("div");
        header.className = "observations-intensity-header";
        header.style.backgroundColor = config.color;
        header.style.cursor = "default";

        const labelText = `震度 ${intStr.replace("-", "弱").replace("+", "強")}`;
        header.innerHTML = `<span class="observations-intensity-label" style="color: ${config.fontColor}; padding-left: 8px;">${labelText}</span>`;

        const content = document.createElement("div");
        content.className = "observations-intensity-content";
        content.style.borderLeft = "2px solid " + config.color;

        forecastByInt[intStr].forEach((f) => {
          const codeNum = Number.parseInt(f.Code);
          const areaInfo = eewState.areaCodes
            ? eewState.areaCodes.get(codeNum) || { ja: f.Name, en: f.Code }
            : { ja: f.Name, en: f.Code };

          const prefDiv = document.createElement("div");
          prefDiv.className = "observation-area";

          const prefRow = document.createElement("div");
          prefRow.className = "observation-row area-row";
          prefRow.innerHTML = `<span class="observation-ja">${areaInfo.ja}</span><span class="observation-dot">·</span><span class="observation-en">${areaInfo.en}</span>`;

          prefDiv.appendChild(prefRow);
          content.appendChild(prefDiv);
        });

        section.appendChild(header);
        section.appendChild(content);
        observationsContainer.appendChild(section);
      }
    }

    // Force open observations and lock it
    const obsWrapper = infoBox.querySelector(".observations-list-wrapper");
    if (obsWrapper) {
      obsWrapper.classList.add("expanded");
      const toggleBtn = obsWrapper.querySelector(".observations-list-toggle");
      if (toggleBtn) toggleBtn.style.display = "none"; // Lock toggle
    }
  }
}
