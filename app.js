// Контроллер интерфейса тактической 3D-визуализации ПВО Израиля
(function () {
  const canvas = document.getElementById('scene3d');
  // Без WebGL 3D-сцена невозможна: вместо пустого экрана показываем причину
  const probe = document.createElement('canvas');
  const gl = window.THREE && (probe.getContext('webgl2') || probe.getContext('webgl'));
  if (!gl) {
    const msg = document.createElement('div');
    msg.style.cssText = 'position:fixed;inset:0;z-index:999;display:flex;align-items:center;justify-content:center;padding:24px;background:#03070e;color:#e2e8f0;font:16px/1.5 system-ui,sans-serif;text-align:center';
    msg.textContent = window.THREE
      ? 'Браузер не смог включить 3D-графику (WebGL). Включите аппаратное ускорение в настройках браузера или откройте страницу в другом браузере.'
      : 'Не удалось загрузить 3D-библиотеку. Обновите страницу.';
    document.body.appendChild(msg);
    return;
  }
  const loseProbe = gl.getExtension('WEBGL_lose_context');
  if (loseProbe) loseProbe.loseContext();
  const layerListEl = document.getElementById('layerList');
  const specCardEl = document.getElementById('specCard');
  const activeTargetsListEl = document.getElementById('activeTargetsList');
  const activeCountBadgeEl = document.getElementById('activeCountBadge');
  const btnSlowMo = document.getElementById('btnSlowMo');
  const telemetryLogEl = document.getElementById('telemetryLog');

  const statLaunchedEl = document.getElementById('statLaunched');
  const statInterceptorsEl = document.getElementById('statInterceptors');
  const statInterceptedEl = document.getElementById('statIntercepted');
  const statMissedEl = document.getElementById('statMissed');
  const statEfficiencyEl = document.getElementById('statEfficiency');
  const statBreakthroughEl = document.getElementById('statBreakthrough');

  const btnMapStyle = document.getElementById('btnMapStyle');
  const btnDomes = document.getElementById('btnDomes');
  const btnTrails = document.getElementById('btnTrails');
  const btnAutoFly = document.getElementById('btnAutoFly');
  const btnDots = document.getElementById('btnDots');
  const btnDebris = document.getElementById('btnDebris');
  const btnLabels = document.getElementById('btnLabels');
  const btnSound = document.getElementById('btnSound');
  const btnTrailer = document.getElementById('btnTrailer');
  const btnToggleHud = document.getElementById('btnToggleHud');
  const btnRestoreHud = document.getElementById('btnRestoreHud');

  const trailerOverlay = document.getElementById('trailerOverlay');
  const trailerCaption = document.getElementById('trailerCaption');
  const btnStopTrailer = document.getElementById('btnStopTrailer');
  const tmName = document.getElementById('tmName');
  const tmSpeed = document.getElementById('tmSpeed');
  const tmAlt = document.getElementById('tmAlt');
  const tmTti = document.getElementById('tmTti');
  const tmRate = document.getElementById('tmRate');

  const btnHelp = document.getElementById('btnHelp');
  const helpModal = document.getElementById('helpModal');
  const btnCloseHelp = document.getElementById('btnCloseHelp');
  const btnStartOk = document.getElementById('btnStartOk');

  // Левая панель: вкладки + гармоничная карточка ПВО + редактор ПУ + сценарии
  const tabDefCountEl = document.getElementById('tabDefCount');
  const tabPuCountEl = document.getElementById('tabPuCount');
  const defenseListView = document.getElementById('defenseListView');
  const defenseDetailView = document.getElementById('defenseDetailView');
  const defenseDetailBody = document.getElementById('defenseDetailBody');
  const btnDefenseBack = document.getElementById('btnDefenseBack');
  const detailStatusText = document.getElementById('detailStatusText');
  const detailStatusToggle = document.getElementById('detailStatusToggle');
  const btnDefPrev = document.getElementById('btnDefPrev');
  const btnDefNext = document.getElementById('btnDefNext');
  const detailNavPos = document.getElementById('detailNavPos');

  const btnAddDefense = document.getElementById('btnAddDefense');
  const btnAddThreat = document.getElementById('btnAddThreat');
  const btnMarkBatteries = document.getElementById('btnMarkBatteries');
  const btnToggleAllDef = document.getElementById('btnToggleAllDef');
  const btnMarkThreatLaunchers = document.getElementById('btnMarkThreatLaunchers');
  const launcherEditorList = document.getElementById('launcherEditorList');
  const addDefensePicker = document.getElementById('addDefensePicker');
  const addThreatPicker = document.getElementById('addThreatPicker');
  const btnCancelPlace = document.getElementById('btnCancelPlace');
  const btnCancelPlaceThreat = document.getElementById('btnCancelPlaceThreat');
  const placementBanner = document.getElementById('placementBanner');
  const placementBannerText = document.getElementById('placementBannerText');
  const btnBannerCancel = document.getElementById('btnBannerCancel');

  const btnClearLog = document.getElementById('btnClearLog');
  const btnClearSkyQuick = document.getElementById('btnClearSkyQuick');
  const btnResetScene = document.getElementById('btnResetScene');
  const btnResetStats = document.getElementById('btnResetStats');
  const btnSalvo = document.getElementById('btnSalvo');

  let selectedId = 'arrow-3';
  let defenseViewMode = 'list'; // 'list' | 'detail'
  let activeLeftTab = 'defense'; // 'defense' | 'launchers' | 'scenarios'
  let hudHidden = false;
  let lastNonZeroTimeScale = 1;

  const TIER_SHORT = {
    5: 'КОСМОС',
    4: 'ВЕРХНИЙ',
    3: 'СРЕДНИЙ',
    1: 'БЛИЖНИЙ'
  };

  const TEST_THREAT_BY_SYSTEM = {
    'iron-dome': { key: 'rocket', label: 'РСЗО «Град»' },
    'davids-sling': { key: 'cruise', label: 'Крылатая «Сумар»' },
    'arrow-2': { key: 'ballisticMid', label: 'БР «Гадр»' },
    'arrow-3': { key: 'ballisticSpace', label: 'БР «Шахаб-3»' }
  };

  const engine = new window.DefenseEngine3D(canvas, {
    onSystemsChange() {
      renderLayers();
      if (defenseViewMode === 'detail') {
        const exists = engine.systems.some((s) => s.id === selectedId);
        if (!exists) {
          closeDefenseDetail();
        } else {
          renderDefenseDetail();
        }
      }
    },
    onThreatLaunchersChange(counts) {
      if (counts) {
        Object.entries(counts).forEach(([key, count]) => {
          const badge = document.querySelector(`[data-count="${key}"]`);
          if (badge) badge.textContent = String(count);
        });
      }
      renderLauncherEditor();
    },
    onPlacementChange(mode) {
      const active = !!mode;
      const isDefenseMode = !!(mode && (mode.category === 'defense' || mode.category === 'defense-move'));
      const isThreatMode = !!(
        mode &&
        (mode.category === 'threat' || mode.category === 'threat-target' || mode.category === 'threat-move')
      );
      if (isThreatMode) {
        window._placementAutoThreatMarkers = true;
        if (!engine.showThreatLauncherMarkers) {
          engine.setShowThreatLauncherMarkers(true);
        }
        if (typeof updateMarkerToggleButtons === 'function') updateMarkerToggleButtons();
      } else if (window._placementAutoThreatMarkers) {
        window._placementAutoThreatMarkers = false;
        if (engine.showThreatLauncherMarkers) {
          engine.setShowThreatLauncherMarkers(false);
        }
        if (typeof updateMarkerToggleButtons === 'function') updateMarkerToggleButtons();
      }
      if (isDefenseMode) {
        window._placementAutoDefenseMarkers = true;
        if (!engine.showBatteryMarkers) {
          engine.setShowBatteryMarkers(true);
        }
        if (typeof updateMarkerToggleButtons === 'function') updateMarkerToggleButtons();
      } else if (window._placementAutoDefenseMarkers) {
        window._placementAutoDefenseMarkers = false;
        if (engine.showBatteryMarkers) {
          engine.setShowBatteryMarkers(false);
        }
        if (typeof updateMarkerToggleButtons === 'function') updateMarkerToggleButtons();
        if (typeof defenseViewMode !== 'undefined' && defenseViewMode === 'detail' && typeof renderDefenseDetail === 'function') {
          renderDefenseDetail();
        }
      }
      const defType = mode && mode.category === 'defense' ? mode.typeId : null;
      const threatKey =
        mode && (mode.category === 'threat' || mode.category === 'threat-target' || mode.category === 'threat-move')
          ? mode.presetKey
          : null;
      document.body.classList.toggle('placing-defense', active);
      document.querySelectorAll('.picker-btn[data-place-type]').forEach((b) => {
        b.classList.toggle('active', b.dataset.placeType === defType);
      });
      document.querySelectorAll('[data-place-threat]').forEach((b) => {
        b.classList.toggle('active', mode && mode.category === 'threat' && b.dataset.placeThreat === threatKey);
      });
      if (btnCancelPlace) btnCancelPlace.style.display = defType ? 'block' : 'none';
      if (btnCancelPlaceThreat) {
        btnCancelPlaceThreat.style.display = mode && mode.category === 'threat' ? 'block' : 'none';
      }
      if (placementBanner) {
        placementBanner.style.display = active ? 'flex' : 'none';
        placementBanner.style.borderColor =
          mode && mode.errorMsg ? 'rgba(244, 63, 94, 0.85)' : 'rgba(56, 189, 248, 0.72)';
        if (active && placementBannerText) {
          if (defType) {
            const tpl = window.DEFENSE_SYSTEMS.find((s) => s.id === defType);
            placementBannerText.textContent = `Кликните на карте, чтобы поставить ПВО «${tpl ? tpl.name : defType}»`;
          } else if (mode.category === 'defense-move') {
            placementBannerText.textContent = `Кликните на карте, куда перенести ПВО «${mode.systemName || ''}»`;
          } else if (mode.category === 'threat') {
            const preset = window.THREAT_PRESETS && window.THREAT_PRESETS[threatKey];
            const rng =
              preset && preset.maxRangeKm
                ? ` (дальность ${preset.minRangeKm || 4}–${preset.maxRangeKm} км)`
                : '';
            placementBannerText.textContent = `🎯 Шаг 1/2: Кликните на карте, где поставить ПУ «${preset ? preset.label : threatKey}»${rng}`;
          } else if (mode.category === 'threat-move') {
            const preset = window.THREAT_PRESETS && window.THREAT_PRESETS[threatKey];
            placementBannerText.textContent = `↔ Кликните на карте, куда сдвинуть ПУ «${preset ? preset.label : threatKey}»`;
          } else if (mode.category === 'threat-target') {
            const preset = window.THREAT_PRESETS && window.THREAT_PRESETS[threatKey];
            if (mode.errorMsg) {
              placementBannerText.textContent = `⚠ ${mode.errorMsg}`;
            } else {
              placementBannerText.textContent = `🎯 Шаг 2/2: Кликните в рабочей зоне (${mode.minRangeKm}–${mode.maxRangeKm} км), чтобы задать цель для «${preset ? preset.label : threatKey}»`;
            }
          }
        }
      }
      if (!defType && addDefensePicker) {
        addDefensePicker.style.display = 'none';
        if (btnAddDefense) btnAddDefense.classList.remove('active');
      }
      if (!(mode && mode.category === 'threat') && addThreatPicker) {
        addThreatPicker.style.display = 'none';
        if (btnAddThreat) btnAddThreat.classList.remove('active');
      }
    },
    onStatsChange(stats) {
      if (statLaunchedEl) statLaunchedEl.textContent = stats.launched || 0;
      if (statInterceptorsEl) statInterceptorsEl.textContent = stats.interceptorsLaunched || 0;
      if (statInterceptedEl) statInterceptedEl.textContent = stats.intercepted || 0;
      if (statMissedEl) statMissedEl.textContent = stats.missed || 0;
      const resolved = (stats.intercepted || 0) + (stats.missed || 0);
      if (statEfficiencyEl) {
        if (resolved === 0) {
          statEfficiencyEl.textContent = '—';
          statEfficiencyEl.style.color = '#38bdf8';
        } else {
          const pct = Math.round((stats.intercepted / resolved) * 100);
          statEfficiencyEl.textContent = `${pct}%`;
          statEfficiencyEl.style.color = pct >= 80 ? '#34d399' : pct >= 50 ? '#fbbf24' : '#f87171';
        }
      }
      if (statBreakthroughEl) {
        if (resolved === 0) {
          statBreakthroughEl.textContent = '—';
          statBreakthroughEl.style.color = '#94a3b8';
        } else {
          const missPct = Math.round((stats.missed / resolved) * 100);
          statBreakthroughEl.textContent = `${missPct}%`;
          statBreakthroughEl.style.color = missPct === 0 ? '#34d399' : missPct <= 20 ? '#fbbf24' : '#f87171';
        }
      }
    },
    onLog(entry) {
      const empty = telemetryLogEl.querySelector('.log-empty');
      if (empty) empty.remove();

      const t = String(entry.title || '');
      const isIntercept = t.includes('ПЕРЕХВАТ');
      const isMiss = t.includes('ПРОРЫВ');
      const isWarn = t.includes('ПЕРЕДАЧА') || t.includes('БОЕКОМПЛЕКТ') || t.includes('ВНЕЗАПНАЯ') || t.includes('НЕТ ЦЕЛИ');
      const dotColor = isIntercept ? '#34d399' : isMiss ? '#ef4444' : isWarn ? '#fbbf24' : entry.color || '#38bdf8';

      const item = document.createElement('div');
      item.className = 'log-term-row';
      item.style.setProperty('--log-c', dotColor);
      item.innerHTML = `
        <div class="log-term-head">
          <span class="log-term-title">${entry.title}</span>
          <span class="log-term-time">${entry.time}</span>
        </div>
        ${entry.detail ? `<div class="log-term-detail">${entry.detail}</div>` : ''}
      `;
      telemetryLogEl.prepend(item);

      while (telemetryLogEl.children.length > 50) {
        telemetryLogEl.lastElementChild.remove();
      }

      // Тост-уведомления критических событий, когда правая панель свёрнута
      if ((document.body.classList.contains('right-collapsed') && (isMiss || isWarn)) || t.includes('НЕТ ЦЕЛИ')) {
        const toastStack = document.getElementById('toastStack');
        if (toastStack) {
          const toast = document.createElement('div');
          toast.className = 'hud-toast';
          toast.style.setProperty('--toast-c', dotColor);
          toast.textContent = `${entry.title}${entry.detail ? ` — ${entry.detail}` : ''}`;
          toastStack.appendChild(toast);
          while (toastStack.children.length > 3) toastStack.firstElementChild.remove();
          setTimeout(() => toast.remove(), 3200);
        }
      }
    },
    onScenarioState(st) {
      const strip = document.getElementById('scenarioProgressStrip');
      const spName = document.getElementById('spName');
      const spMeta = document.getElementById('spMeta');
      const spFill = document.getElementById('spFill');
      document.body.classList.toggle('scenario-active', !!(st && st.active));
      if (strip) strip.style.display = st && st.active ? 'flex' : 'none';
      if (st && st.active) {
        if (spName) spName.textContent = st.name || 'СЦЕНАРИЙ';
        if (spMeta) spMeta.textContent = `${st.progress}% · ост. ${st.remaining}`;
        if (spFill) spFill.style.width = `${st.progress}%`;
      }
    },
    onScenarioComplete(rep) {
      const modal = document.getElementById('aarModal');
      if (!modal || !rep) return;
      const tEl = document.getElementById('aarTitle');
      const gEl = document.getElementById('aarGrade');
      const pEl = document.getElementById('aarPct');
      const mEl = document.getElementById('aarMiss');
      const sEl = document.getElementById('aarSaved');
      const aEl = document.getElementById('aarMinAlt');
      if (tEl) tEl.textContent = rep.name;
      if (gEl) gEl.textContent = rep.grade;
      if (pEl) pEl.textContent = `${rep.interceptPct}% (${rep.intercepted})`;
      if (mEl) mEl.textContent = String(rep.cityHits);
      if (sEl) sEl.textContent = String(rep.savedOpenArea);
      if (aEl) aEl.textContent = rep.minInterceptAltKm != null ? `${rep.minInterceptAltKm} км` : '—';
      modal.style.display = 'flex';
    },
    onTimeScaleAuto(scale) {
      document.querySelectorAll('[data-timescale]').forEach((b) => {
        b.classList.toggle('active', Number(b.dataset.timescale) === scale);
      });
    },
    onThreatsChange(list) {
      const focusedItem = list.find((t) => t.focused) || null;
      const liveThreats = list.filter((t) => t.kind === 'threat');
      window.dispatchEvent(new CustomEvent('pvo:threats', { detail: { focused: focusedItem, live: liveThreats.length } }));
      if (activeCountBadgeEl) {
        activeCountBadgeEl.textContent = String(liveThreats.length);
      }
      updateStageFollowBtn(focusedItem);
      const btnActiveTargets = document.getElementById('btnActiveTargetsCount');
      if (btnActiveTargets) {
        btnActiveTargets.classList.toggle('has-targets', liveThreats.length > 0);
      }

      // В правой панели карточка телеметрии показывает только живое слежение за целью/перехватчиком
      if (focusedItem) {
        specCardEl.style.display = 'flex';
        renderFocusedCard(focusedItem);
      } else {
        specCardEl.style.display = 'none';
      }

      // Обновляем живую телеметрию на нижней полосе «Трейлера» (English)
      if (engine.trailerRunning && tmName) {
        const toEn = (s) =>
          String(s || '—')
            .replace(/Перехватчик\s*/gi, 'Interceptor ')
            .replace(/Железный купол/gi, 'Iron Dome')
            .replace(/Праща Давида/gi, "David's Sling")
            .replace(/Хец-3/gi, 'Arrow-3')
            .replace(/Хец-2/gi, 'Arrow-2')
            .replace(/БПЛА\s*/gi, 'UAV ')
            .replace(/РСЗО/gi, 'MLRS')
            .replace(/«Град»|Град/gi, 'Grad')
            .replace(/Крылатая/gi, 'Cruise')
            .replace(/«Сумар»|Сумар/gi, 'Soumar')
            .replace(/«Гадр»|Гадр/gi, 'Ghadr')
            .replace(/«Шахаб-3»|Шахаб-3/gi, 'Shahab-3')
            .replace(/\(атм\.\)/gi, '(Atm.)')
            .replace(/\(космос\)/gi, '(Space)')
            .replace(/Тамир/gi, 'Tamir')
            .replace(/Станнер/gi, 'Stunner')
            .replace(/Мах(?:а|ов)?/gi, 'Mach')
            .replace(/км\/ч/gi, 'km/h')
            .replace(/км\/с/gi, 'km/s')
            .replace(/км/gi, 'km')
            .replace(/мин/gi, 'm')
            .replace(/(\d)\s*с\b/g, '$1 s')
            .replace(/Перехват!/gi, 'IMPACT!')
            .replace(/Нет перехвата/gi, 'No intercept');

        const eff = engine.currentEffectiveScale ?? engine.timeScale;
        if (tmRate) {
          if (eff < 0.8) {
            tmRate.textContent = `${eff.toFixed(2)}× SLOW-MO`;
            tmRate.style.color = '#fb7185';
          } else {
            tmRate.textContent = `${Math.round(eff)}×`;
            tmRate.style.color = eff > 1 ? '#fbbf24' : '#34d399';
          }
        }
        const active = focusedItem || list.find((t) => t.kind === 'interceptor') || list[0];
        if (active) {
          tmName.textContent = toEn(active.label);
          tmSpeed.textContent = toEn(active.speedLabel || '—');
          tmAlt.textContent = Number.isFinite(active.altitudeKm) ? `${active.altitudeKm.toFixed(2)} km` : '—';
          tmTti.textContent = toEn(active.ttiLabel || '—');
        } else {
          tmName.textContent = 'Intercept Complete';
          tmSpeed.textContent = '—';
          tmAlt.textContent = '—';
          tmTti.textContent = '💥 0.0 s';
        }
      }

      if (list.length === 0) {
        activeTargetsListEl.innerHTML = '<div class="log-empty">Нет летящих целей</div>';
        return;
      }

      const emptyEl = activeTargetsListEl.querySelector('.log-empty');
      if (emptyEl) emptyEl.remove();

      // Группировка однотипных целей («БПЛА ×14», «РСЗО ×12») вместо длинного списка одинаковых строк
      const groups = new Map();
      list.forEach((t) => {
        const key = `${t.kind}:${t.label}`;
        if (!groups.has(key)) {
          groups.set(key, { key, label: t.label, color: t.color, items: [], focused: false });
        }
        const g = groups.get(key);
        g.items.push(t);
        if (t.focused) g.focused = true;
      });

      const activeKeys = new Set(groups.keys());
      Array.from(activeTargetsListEl.querySelectorAll('.target-group-row')).forEach((el) => {
        if (!activeKeys.has(el.dataset.gkey)) el.remove();
      });
      Array.from(activeTargetsListEl.querySelectorAll('.target-chip')).forEach((el) => el.remove());

      groups.forEach((g) => {
        let row = activeTargetsListEl.querySelector(`.target-group-row[data-gkey="${CSS.escape(g.key)}"]`);
        if (!row) {
          row = document.createElement('div');
          row.className = 'target-group-row';
          row.dataset.gkey = g.key;
          row.innerHTML = `
            <span class="target-group-left">
              <span class="target-group-dot"></span>
              <span class="target-group-name"></span>
            </span>
            <span class="target-group-count"></span>
          `;
          activeTargetsListEl.appendChild(row);
        }
        row.querySelector('.target-group-dot').style.background = g.color;
        const sample = g.items[0];
        const altStr = Number.isFinite(sample.altitudeKm) ? `${sample.altitudeKm.toFixed(1)} км` : '0 км';
        row.querySelector('.target-group-name').textContent =
          g.items.length > 1 ? g.label : `${g.label} · ${altStr}`;
        row.querySelector('.target-group-count').textContent =
          g.focused ? '● Камера' : g.items.length > 1 ? `×${g.items.length}` : 'Следить';
        row.onclick = () => {
          const curFocused = g.items.find((x) => x.focused);
          if (curFocused) {
            engine.unfollowThreat();
          } else {
            engine.followThreat(g.items[0].id);
          }
        };
      });
    }
  });

  // Доступ к движку для мобильного интерфейса (mobile.js)
  window.pvoEngine = engine;

  // ==================== ЛЕВЫЕ ВКЛАДКИ (ПВО / ПУ УГРОЗ / СЦЕНАРИИ) ====================
  function switchLeftTab(tabName) {
    if (tabName === 'defense' && activeLeftTab === 'defense' && defenseViewMode === 'detail') {
      closeDefenseDetail();
      return;
    }
    activeLeftTab = tabName;
    document.querySelectorAll('.left-tab').forEach((btn) => {
      const isMatch = btn.dataset.leftTab === tabName;
      btn.classList.toggle('active', isMatch);
      btn.setAttribute('aria-selected', String(isMatch));
    });
    const panes = {
      defense: document.getElementById('tabDefense'),
      launchers: document.getElementById('tabLaunchers'),
      scenarios: document.getElementById('tabScenarios')
    };
    Object.entries(panes).forEach(([k, el]) => {
      if (el) el.classList.toggle('active', k === tabName);
    });
    if (tabName === 'launchers') {
      renderLauncherEditor();
    }
  }

  document.querySelectorAll('.left-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchLeftTab(btn.dataset.leftTab));
  });

  function getSortedSystems() {
    return [...engine.systems].sort((a, b) => {
      if ((b.tier || 0) !== (a.tier || 0)) return (b.tier || 0) - (a.tier || 0);
      if (!!a.isCustom !== !!b.isCustom) return a.isCustom ? 1 : -1;
      return 0;
    });
  }

  function openDefenseDetail(sysId) {
    selectedId = sysId;
    engine.selectSystem(sysId);
    defenseViewMode = 'detail';
    if (defenseListView) defenseListView.style.display = 'none';
    if (defenseDetailView) defenseDetailView.style.display = 'flex';
    renderDefenseDetail();
  }

  function closeDefenseDetail() {
    defenseViewMode = 'list';
    if (defenseDetailView) defenseDetailView.style.display = 'none';
    if (defenseListView) defenseListView.style.display = 'flex';
    renderLayers();
  }

  if (btnDefenseBack) {
    btnDefenseBack.addEventListener('click', closeDefenseDetail);
  }

  function renderDefenseDetail() {
    const sorted = getSortedSystems();
    const idx = Math.max(0, sorted.findIndex((s) => s.id === selectedId));
    const sys = sorted[idx] || sorted[0];
    if (!sys || !defenseDetailBody) return;
    selectedId = sys.id;

    const isVisible = !!engine.visibleLayers[sys.id];
    const baseType = sys.typeId || sys.id;
    const testCfg = TEST_THREAT_BY_SYSTEM[baseType] || { key: 'rocket', label: 'РСЗО' };

    if (detailStatusToggle) {
      detailStatusToggle.checked = isVisible;
      detailStatusToggle.style.setProperty('--layer-color', sys.color);
    }
    if (detailStatusText) {
      detailStatusText.textContent = isVisible ? 'Активна' : 'Отключена';
      detailStatusText.style.color = isVisible ? '#34d399' : '#94a3b8';
    }
    if (detailNavPos) {
      detailNavPos.textContent = `${idx + 1} / ${sorted.length}`;
    }

    const tagsHtml = (sys.targets || [])
      .map((t) => `<span class="spec-tag">${t}</span>`)
      .join('');

    const fourthActionBtn = `<button class="detail-action-btn detail-action-danger" id="btnDetailRemove">Удалить ПВО</button>`;

    defenseDetailBody.innerHTML = `
      <div class="detail-hero" style="--def-c: ${sys.color}">
        <span class="detail-tier">${sys.tierLabel}</span>
        <div class="detail-name">${sys.name}</div>
        <div class="detail-sub">${sys.hebrew} · ${sys.isCustom ? 'Развёрнута вручную' : sys.status}</div>
      </div>

      <div class="detail-actions" style="--def-c: ${sys.color}">
        <button class="detail-action-btn detail-action-primary" id="btnDetailFly" title="Перелететь камерой прямо к 3D-батарее">
          К батарее
        </button>
        <button class="detail-action-btn" id="btnDetailMove" title="Перенести эту батарею ПВО в другую точку на карте">
          Перенести ПВО
        </button>
        <button class="detail-action-btn detail-action-primary" id="btnDetailTest" title="Запустить цель «${testCfg.label}» для проверки этого комплекса">
          Тест: ${testCfg.label.split(' ')[0]}
        </button>
        <button class="detail-action-btn" id="btnDetailDome" title="Показать/скрыть 3D-купол только этой батареи ПВО">
          ${engine.isSystemDomeVisible(sys.id) ? 'Скрыть купол' : 'Показать купол'}
        </button>
        ${fourthActionBtn}
      </div>

      <div class="spec-grid">
        <div class="spec-cell">
          <div class="spec-cell-label">Высота</div>
          <div class="spec-cell-val">${sys.altitudeLabel}</div>
        </div>
        <div class="spec-cell">
          <div class="spec-cell-label">Дальность</div>
          <div class="spec-cell-val">${sys.rangeLabel}</div>
        </div>
        <div class="spec-cell">
          <div class="spec-cell-label">Скорость</div>
          <div class="spec-cell-val">${sys.speed}</div>
        </div>
        <div class="spec-cell">
          <div class="spec-cell-label">Цена пуска</div>
          <div class="spec-cell-val">${sys.costPerShot}</div>
        </div>
      </div>

      <p class="spec-desc">${sys.description}</p>

      <div>
        <div class="spec-cell-label" style="margin-bottom: 5px;">Основные цели · ${sys.manufacturer}</div>
        <div class="spec-tags">${tagsHtml}</div>
      </div>
    `;

    const btnFly = document.getElementById('btnDetailFly');
    if (btnFly) {
      btnFly.addEventListener('click', () => {
        document.querySelectorAll('.cam-btn[data-preset]').forEach((b) => b.classList.remove('active'));
        engine.focusOnDefenseSystem(sys.id);
      });
    }

    const btnMove = document.getElementById('btnDetailMove');
    if (btnMove) {
      btnMove.addEventListener('click', () => {
        if (!engine.showBatteryMarkers) {
          engine.setShowBatteryMarkers(true);
          updateMarkerToggleButtons();
        }
        engine.startMoveDefenseMode(sys.id);
      });
    }

    const btnTest = document.getElementById('btnDetailTest');
    if (btnTest) {
      btnTest.addEventListener('click', () => {
        if (!engine.visibleLayers[sys.id]) {
          engine.setLayerVisible(sys.id, true);
          renderLayers();
          renderDefenseDetail();
        }
        engine.launchThreatBurst(testCfg.key, 1, 0.45, true);
      });
    }

    const btnDome = document.getElementById('btnDetailDome');
    if (btnDome) {
      btnDome.addEventListener('click', () => {
        if (engine.showDomes) {
          engine.setShowDomes(false);
          if (btnDomes) btnDomes.classList.remove('active');
        } else {
          engine.toggleSystemDome(sys.id);
        }
        renderDefenseDetail();
      });
    }

    const btnRem = document.getElementById('btnDetailRemove');
    if (btnRem) {
      btnRem.addEventListener('click', () => {
        engine.removeDefenseSystem(sys.id);
        closeDefenseDetail();
      });
    }

    const btnMrk = document.getElementById('btnDetailMarkers');
    if (btnMrk) {
      btnMrk.addEventListener('click', () => {
        const next = !engine.showBatteryMarkers;
        engine.setShowBatteryMarkers(next);
        if (btnMarkBatteries) btnMarkBatteries.classList.toggle('active', next);
        renderDefenseDetail();
      });
    }
  }

  if (detailStatusToggle) {
    detailStatusToggle.addEventListener('change', () => {
      engine.setLayerVisible(selectedId, detailStatusToggle.checked);
      renderLayers();
      renderDefenseDetail();
    });
  }

  if (btnDefPrev) {
    btnDefPrev.addEventListener('click', () => {
      const sorted = getSortedSystems();
      if (!sorted.length) return;
      const idx = sorted.findIndex((s) => s.id === selectedId);
      const nextIdx = (idx - 1 + sorted.length) % sorted.length;
      openDefenseDetail(sorted[nextIdx].id);
    });
  }

  if (btnDefNext) {
    btnDefNext.addEventListener('click', () => {
      const sorted = getSortedSystems();
      if (!sorted.length) return;
      const idx = sorted.findIndex((s) => s.id === selectedId);
      const nextIdx = (idx + 1) % sorted.length;
      openDefenseDetail(sorted[nextIdx].id);
    });
  }

  // Рендерим список эшелонов (от космоса к земле)
  function renderLayers() {
    layerListEl.innerHTML = '';
    const topDown = getSortedSystems();
    const activeCount = topDown.filter((s) => engine.visibleLayers[s.id]).length;
    if (tabDefCountEl) {
      tabDefCountEl.textContent = `${activeCount}/${topDown.length}`;
    }
    if (btnToggleAllDef) {
      btnToggleAllDef.textContent = activeCount > 0 ? 'Выкл все' : 'Вкл все';
    }

    topDown.forEach((sys) => {
      const isSelected = sys.id === selectedId;
      const isVisible = !!engine.visibleLayers[sys.id];

      const row = document.createElement('div');
      row.className = `layer-item${isSelected ? ' selected' : ''}${!isVisible ? ' disabled' : ''}`;
      row.style.setProperty('--layer-color', sys.color);

      const removeBtnHtml = `<button class="layer-remove-btn" title="Удалить батарею ${sys.name}" aria-label="Удалить ${sys.name}">✕</button>`;

      row.innerHTML = `
        <div class="layer-info">
          <div class="layer-title-row">
            <div class="layer-title">${sys.name}</div>
            <span class="layer-tier-pill">${TIER_SHORT[sys.tier] || 'ПВО'}</span>
          </div>
          <div class="layer-meta">выс. ${sys.altitudeLabel} · дальн. ${sys.rangeLabel}</div>
        </div>
        ${removeBtnHtml}
        <input type="checkbox" class="layer-toggle" ${isVisible ? 'checked' : ''} aria-label="Включить ${sys.name}" />
        <span class="layer-chevron" aria-hidden="true">›</span>
      `;

      const toggle = row.querySelector('.layer-toggle');
      toggle.addEventListener('click', (e) => {
        e.stopPropagation();
        engine.setLayerVisible(sys.id, toggle.checked);
        row.classList.toggle('disabled', !toggle.checked);
        renderLayers();
      });

      const removeBtn = row.querySelector('.layer-remove-btn');
      if (removeBtn) {
        removeBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          engine.removeDefenseSystem(sys.id);
        });
      }

      row.addEventListener('click', () => {
        openDefenseDetail(sys.id);
      });

      layerListEl.appendChild(row);
    });
  }

  // ==================== ЖИВАЯ КАРТОЧКА СЛЕЖЕНИЯ (ПРАВАЯ ПАНЕЛЬ) ====================
  // Карточка перерисовывается несколько раз в секунду, поэтому кнопку ловим по нажатию, а не по отпусканию
  specCardEl.addEventListener('pointerdown', (e) => {
    if (e.button === 0 && e.target.closest('[data-stage-toggle]')) engine.toggleStageFollow();
  });
  const STAGE_WAIT = 'Следить за ступенью: после отделения';
  const stageToggleHtml = (label, off = false) =>
    `<button class="tool-pill" data-stage-toggle title="Клавиша B" ${off ? 'disabled' : ''} style="width: 100%; margin: 8px 0 4px;">${label}</button>`;

  // Та же кнопка вверху экрана: она на виду, даже когда карточка не помещается в правую панель
  const stageFollowBtn = document.getElementById('stageFollowBtn');
  stageFollowBtn.addEventListener('click', () => {
    engine.toggleStageFollow();
    stageFollowBtn.blur();
  });
  function updateStageFollowBtn(item) {
    const onStage = !!item && item.kind === 'stage';
    const show = !!item && !engine.trailerRunning && (onStage ? item.hasWarhead : !!item.stageState);
    stageFollowBtn.hidden = !show;
    if (!show) return;
    const wait = !onStage && item.stageState === 'wait';
    const text = onStage ? (item.pvo ? 'Вернуться к перехватчику' : 'Вернуться к боеголовке') : wait ? STAGE_WAIT : 'Следить за ступенью';
    stageFollowBtn.disabled = wait;
    stageFollowBtn.classList.toggle('ready', !onStage && !wait);
    const label = stageFollowBtn.firstElementChild;
    if (label.textContent !== text) label.textContent = text;
  }

  function renderFocusedCard(item) {
    const altText = Number.isFinite(item.altitudeKm) ? `${item.altitudeKm.toFixed(2)} км` : '0.00 км';
    if (item.kind === 'threat') {
      const icStatus = item.interceptorActive
        ? `${item.interceptorName} (${item.interceptorAltKm.toFixed(1)} км)`
        : item.interceptorName;
      const timingHtml = item.hasIntercept
        ? `
          <div class="spec-cell" style="border-color: rgba(251, 191, 36, 0.35); background: rgba(251, 191, 36, 0.08);">
            <div class="spec-cell-label">⏱ До перехвата</div>
            <div class="spec-cell-val" style="color: #fde047; font-size: 13px;">${item.ttiLabel || '—'}</div>
          </div>
          <div class="spec-cell" style="border-color: rgba(52, 211, 153, 0.35); background: rgba(52, 211, 153, 0.08);">
            <div class="spec-cell-label">📏 До перехватчика</div>
            <div class="spec-cell-val" style="color: #6ee7b7; font-size: 13px;">${item.pairDistLabel || '—'}</div>
          </div>
          <div class="spec-cell" style="grid-column: span 2; border-color: rgba(248, 113, 113, 0.28); background: rgba(239, 68, 68, 0.06);">
            <div class="spec-cell-label">💥 До попадания на землю (без перехвата)</div>
            <div class="spec-cell-val" style="color: #fca5a5; font-size: 12px;">${item.impactTtiLabel || '—'} · ${item.impactDistLabel || '—'}</div>
          </div>
        `
        : `
          <div class="spec-cell" style="border-color: rgba(248, 113, 113, 0.45); background: rgba(239, 68, 68, 0.12);">
            <div class="spec-cell-label">💥 До попадания на землю</div>
            <div class="spec-cell-val" style="color: #fda4af; font-size: 13.5px;">${item.impactTtiLabel || '—'}</div>
          </div>
          <div class="spec-cell" style="border-color: rgba(251, 146, 60, 0.4); background: rgba(249, 115, 22, 0.1);">
            <div class="spec-cell-label">📏 До точки падения</div>
            <div class="spec-cell-val" style="color: #fdba74; font-size: 13px;">${item.impactDistLabel || '—'}</div>
          </div>
        `;
      specCardEl.innerHTML = `
        <div class="spec-header-row">
          <div class="spec-header">
            <span class="spec-tier" style="color: ${item.color}">СЛЕЖЕНИЕ · ВОЗДУШНАЯ ЦЕЛЬ</span>
            <div class="spec-name">${item.label}</div>
            <div class="spec-hebrew">Район падения: ${item.impactArea}</div>
          </div>
          <button class="mini-btn" id="btnCardUnfollow" title="Открепить камеру (ESC)">✕</button>
        </div>
        ${item.stageState === 'ready' ? stageToggleHtml('Следить за ступенью (B)') : item.stageState ? stageToggleHtml(STAGE_WAIT, true) : ''}

        <div class="spec-grid">
          <div class="spec-cell">
            <div class="spec-cell-label">Высота цели</div>
            <div class="spec-cell-val" style="color: #fbbf24">${altText}</div>
          </div>
          <div class="spec-cell">
            <div class="spec-cell-label">Скорость цели</div>
            <div class="spec-cell-val" style="color: #38bdf8">${item.speedLabel}</div>
          </div>
          <div class="spec-cell">
            <div class="spec-cell-label">Перехватчик</div>
            <div class="spec-cell-val" style="color: ${item.interceptorActive ? '#34d399' : '#fbbf24'}">${icStatus}</div>
          </div>
          <div class="spec-cell">
            <div class="spec-cell-label">Скорость ПВО</div>
            <div class="spec-cell-val" style="color: #34d399">${item.interceptorSpeed}</div>
          </div>
          ${timingHtml}
        </div>
      `;
    } else if (item.kind === 'stage') {
      specCardEl.innerHTML = `
        <div class="spec-header-row">
          <div class="spec-header">
            <span class="spec-tier" style="color: ${item.color}">СЛЕЖЕНИЕ · ОТРАБОТАВШАЯ СТУПЕНЬ</span>
            <div class="spec-name">${item.label}</div>
            <div class="spec-hebrew">${item.stateLabel}</div>
          </div>
          <button class="mini-btn" id="btnCardUnfollow" title="Открепить камеру (ESC)">✕</button>
        </div>
        ${item.hasWarhead ? stageToggleHtml(item.pvo ? 'Вернуться к перехватчику (B)' : 'Вернуться к боеголовке (B)') : ''}

        <div class="spec-grid">
          <div class="spec-cell">
            <div class="spec-cell-label">Высота</div>
            <div class="spec-cell-val" style="color: #fbbf24">${altText}</div>
          </div>
          <div class="spec-cell">
            <div class="spec-cell-label">Скорость</div>
            <div class="spec-cell-val" style="color: #38bdf8">${item.speedLabel}</div>
          </div>
          <div class="spec-cell" style="grid-column: span 2;">
            <div class="spec-cell-label">Нагрев</div>
            <div class="spec-cell-val" style="color: #fdba74">${item.heatPct}%</div>
          </div>
        </div>
      `;
    } else {
      specCardEl.innerHTML = `
        <div class="spec-header-row">
          <div class="spec-header">
            <span class="spec-tier" style="color: ${item.color}">СЛЕЖЕНИЕ · ПЕРЕХВАТЧИК</span>
            <div class="spec-name">${item.label}</div>
            <div class="spec-hebrew">${item.missileName} · Цель: ${item.targetLabel}</div>
          </div>
          <button class="mini-btn" id="btnCardUnfollow" title="Открепить камеру (ESC)">✕</button>
        </div>
        ${item.stageState === 'ready' ? stageToggleHtml('Следить за ступенью (B)') : item.stageState ? stageToggleHtml(STAGE_WAIT, true) : ''}

        <div class="spec-grid">
          <div class="spec-cell">
            <div class="spec-cell-label">Высота</div>
            <div class="spec-cell-val" style="color: #fbbf24">${altText}</div>
          </div>
          <div class="spec-cell">
            <div class="spec-cell-label">Скорость</div>
            <div class="spec-cell-val" style="color: #34d399">${item.speedLabel}</div>
          </div>
          <div class="spec-cell">
            <div class="spec-cell-label">Скорость цели</div>
            <div class="spec-cell-val" style="color: #fb7185">${item.targetSpeed}</div>
          </div>
          <div class="spec-cell">
            <div class="spec-cell-label">Точка встречи</div>
            <div class="spec-cell-val">~${item.interceptAltKm} км</div>
          </div>
          <div class="spec-cell" style="border-color: rgba(251, 191, 36, 0.35); background: rgba(251, 191, 36, 0.08);">
            <div class="spec-cell-label">⏱ До перехвата</div>
            <div class="spec-cell-val" style="color: #fde047; font-size: 13px;">${item.ttiLabel || '—'}</div>
          </div>
          <div class="spec-cell" style="border-color: rgba(251, 113, 133, 0.35); background: rgba(244, 63, 94, 0.08);">
            <div class="spec-cell-label">📏 До цели</div>
            <div class="spec-cell-val" style="color: #fda4af; font-size: 13px;">${item.pairDistLabel || '—'}</div>
          </div>
        </div>
      `;
    }

    const unfollowBtn = document.getElementById('btnCardUnfollow');
    if (unfollowBtn) {
      unfollowBtn.addEventListener('click', () => engine.unfollowThreat());
    }
  }

  // ==================== ВКЛАДКА ПУ УГРОЗ ====================
  let selectedLauncherId = null;

  function renderLauncherEditor() {
    if (!launcherEditorList) return;
    const items = engine.getAllThreatLaunchers();
    if (tabPuCountEl) tabPuCountEl.textContent = String(items.length);

    launcherEditorList.innerHTML = '';

    // Если выбрана конкретная ПУ — показываем единую детальную карточку в том же стиле, что и карточка ПВО!
    const selectedItem = selectedLauncherId ? items.find((it) => it.id === selectedLauncherId) : null;
    if (selectedItem) {
      const card = document.createElement('div');
      card.className = 'defense-detail-body';
      card.style.gap = '10px';
      card.innerHTML = `
        <div class="detail-topbar" style="margin-bottom: 2px;">
          <button class="back-btn" id="btnLauncherBack">← Все ПУ угроз</button>
          <span class="launcher-row-range">${selectedItem.minRangeKm}–${selectedItem.maxRangeKm} км</span>
        </div>
        <div class="detail-hero" style="--def-c: ${selectedItem.color}">
          <span class="detail-tier">ПУСКОВАЯ УСТАНОВКА #${selectedItem.index}</span>
          <div class="detail-name">${selectedItem.label}</div>
          <div class="detail-sub">Позиция: ${selectedItem.locationName}</div>
        </div>
        <div class="detail-actions" style="--def-c: ${selectedItem.color}">
          <button class="detail-action-btn detail-action-primary" id="btnPuFly">К установке</button>
          <button class="detail-action-btn detail-action-primary" id="btnPuFire" ${selectedItem.hasTarget ? '' : 'disabled title="Сначала укажите цель"'}>${selectedItem.hasTarget ? 'Выполнить пуск' : 'Нет цели'}</button>
          <button class="detail-action-btn" id="btnPuMove">Перенести ПУ</button>
          <button class="detail-action-btn ${selectedItem.hasTarget ? '' : 'detail-action-primary'}" id="btnPuTarget">${selectedItem.hasTarget ? 'Изменить цель' : 'Указать цель'}</button>
          ${selectedItem.canDelete ? `<button class="detail-action-btn detail-action-danger" id="btnPuDelete" style="grid-column: 1 / -1;">Удалить ПУ</button>` : ''}
        </div>
        <div class="spec-grid">
          <div class="spec-cell">
            <div class="spec-cell-label">Текущая цель</div>
            <div class="spec-cell-val ${selectedItem.hasTarget ? '' : 'no-target'}">${selectedItem.targetName}</div>
          </div>
          <div class="spec-cell">
            <div class="spec-cell-label">Дистанция</div>
            <div class="spec-cell-val">${selectedItem.hasTarget ? `${selectedItem.distanceKm} км` : '—'}</div>
          </div>
        </div>
      `;

      card.querySelector('#btnLauncherBack').addEventListener('click', () => {
        selectedLauncherId = null;
        renderLauncherEditor();
      });
      card.querySelector('#btnPuFly').addEventListener('click', () => {
        document.querySelectorAll('.cam-btn[data-preset]').forEach((b) => b.classList.remove('active'));
        engine.focusOnThreatLauncher(selectedItem.id);
      });
      card.querySelector('#btnPuFire').addEventListener('click', () => {
        engine.launchFromThreatLauncher(selectedItem.id);
      });
      card.querySelector('#btnPuMove').addEventListener('click', () => {
        if (!engine.showThreatLauncherMarkers) {
          engine.setShowThreatLauncherMarkers(true);
          updateMarkerToggleButtons();
        }
        engine.startMoveLauncherMode(selectedItem.id);
      });
      card.querySelector('#btnPuTarget').addEventListener('click', () => {
        if (!engine.showThreatLauncherMarkers) {
          engine.setShowThreatLauncherMarkers(true);
          updateMarkerToggleButtons();
        }
        engine.startEditLauncherTarget(selectedItem.id);
      });
      const delBtn = card.querySelector('#btnPuDelete');
      if (delBtn) {
        delBtn.addEventListener('click', () => {
          selectedLauncherId = null;
          engine.removeThreatLauncher(selectedItem.id);
        });
      }
      launcherEditorList.appendChild(card);
      return;
    }

    // Список ПУ угроз — 100% единый стиль карточек .layer-item, как во вкладке ПВО!
    items.forEach((item) => {
      const row = document.createElement('div');
      row.className = 'layer-item';
      row.style.setProperty('--layer-color', item.color);
      row.innerHTML = `
        <div class="layer-info">
          <div class="layer-title-row">
            <div class="layer-title">${item.label} #${item.index}</div>
            <span class="layer-tier-pill ${item.hasTarget ? '' : 'no-target'}">${item.hasTarget ? `${item.distanceKm} км` : 'Нет цели'}</span>
          </div>
          <div class="layer-meta">${item.locationName}${item.hasTarget ? ` → ${item.targetName}` : ' · не стреляет'}</div>
        </div>
        <button type="button" class="la-fire" ${item.hasTarget ? '' : 'disabled title="Сначала укажите цель"'}>▶ Пуск</button>
        <span class="layer-chevron" aria-hidden="true">›</span>
      `;
      // пуск прямо из списка, без захода в настройки установки
      row.querySelector('.la-fire').addEventListener('click', (e) => {
        e.stopPropagation();
        engine.launchFromThreatLauncher(item.id);
      });
      row.addEventListener('click', () => {
        selectedLauncherId = item.id;
        renderLauncherEditor();
      });
      launcherEditorList.appendChild(row);
    });
  }

  // ==================== СВОРАЧИВАНИЕ БОКОВЫХ ПАНЕЛЕЙ (< / >) И ДЕБРИФИНГ AAR ====================
  const btnCollapseLeft = document.getElementById('btnCollapseLeft');
  const btnCollapseRight = document.getElementById('btnCollapseRight');
  const setLeftCollapsed = (collapsed) => {
    document.body.classList.toggle('left-collapsed', !!collapsed);
    if (btnCollapseLeft) btnCollapseLeft.textContent = collapsed ? '›' : '‹';
  };
  const setRightCollapsed = (collapsed) => {
    document.body.classList.toggle('right-collapsed', !!collapsed);
    if (btnCollapseRight) btnCollapseRight.textContent = collapsed ? '‹' : '›';
  };
  if (btnCollapseLeft) {
    btnCollapseLeft.addEventListener('click', () => setLeftCollapsed(!document.body.classList.contains('left-collapsed')));
  }
  if (btnCollapseRight) {
    btnCollapseRight.addEventListener('click', () => setRightCollapsed(!document.body.classList.contains('right-collapsed')));
  }

  const aarModal = document.getElementById('aarModal');
  const btnAarClose = document.getElementById('btnAarClose');
  if (btnAarClose && aarModal) {
    btnAarClose.addEventListener('click', () => {
      aarModal.style.display = 'none';
    });
    aarModal.addEventListener('click', (e) => {
      if (e.target === aarModal) aarModal.style.display = 'none';
    });
  }
  const btnExitScenario = document.getElementById('btnExitScenario');
  if (btnExitScenario) {
    btnExitScenario.addEventListener('click', () => {
      engine.clearSimulation();
      setLeftCollapsed(false);
    });
  }

  // ==================== ВКЛАДКА БОЕВЫХ СЦЕНАРИЕВ (АККОРДЕОН) ====================
  document.querySelectorAll('.scenario-acc-head').forEach((head) => {
    head.addEventListener('click', () => {
      const parent = head.closest('.scenario-accordion');
      if (!parent) return;
      const wasOpen = parent.classList.contains('open');
      document.querySelectorAll('.scenario-accordion').forEach((acc) => acc.classList.remove('open'));
      if (!wasOpen) parent.classList.add('open');
    });
  });

  document.querySelectorAll('[data-scenario]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sc = btn.dataset.scenario;
      // Авто-скрытие левой панели при запуске сценария — максимум 3D-пространства!
      setLeftCollapsed(true);
      if (sc === 'sync-april-2024') {
        engine.launchScenarioSyncStrike();
        renderLayers();
      } else if (sc === 'ballistic-oct-2024') {
        engine.launchScenarioBallisticOverload();
        renderLayers();
      } else if (sc === 'two-fronts-2024') {
        engine.launchScenarioTwoFronts();
        renderLayers();
      } else if (sc === 'northern-barrage') {
        engine.launchHezbollahNorthScenario();
      } else if (sc === 'bmc-handoff') {
        engine.systems.forEach((sys) => {
          const t = sys.typeId || sys.id;
          if (t === 'arrow-3') engine.setLayerVisible(sys.id, false);
          if (t === 'arrow-2' || t === 'davids-sling') engine.setLayerVisible(sys.id, true);
        });
        renderLayers();
        engine.launchThreatBurst('ballisticSpace', 1, 0.3, true);
      }
    });
  });

  // ==================== ВЕРХНЯЯ ПАНЕЛЬ И УПРАВЛЕНИЕ ====================
  document.querySelectorAll('.cam-btn[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.cam-btn[data-preset]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      engine.setCameraPreset(btn.dataset.preset);
    });
  });

  let currentStyle = 'satellite';
  btnMapStyle.addEventListener('click', () => {
    currentStyle = currentStyle === 'satellite' ? 'tactical' : 'satellite';
    engine.setMapStyle(currentStyle);
    btnMapStyle.textContent = currentStyle === 'satellite' ? 'Спутник' : 'Тактика';
    const mapAttribution = document.getElementById('mapAttribution');
    if (mapAttribution) mapAttribution.dataset.style = currentStyle;
  });

  function toggleDomes() {
    const next = !engine.showDomes;
    engine.setShowDomes(next);
    btnDomes.classList.toggle('active', next);
    if (defenseViewMode === 'detail') renderDefenseDetail();
  }
  btnDomes.addEventListener('click', toggleDomes);

  const btnAtmosphere = document.getElementById('btnAtmosphere');
  if (btnAtmosphere) {
    btnAtmosphere.addEventListener('click', () => {
      const next = !engine.showAtmosphere;
      engine.setShowAtmosphere(next);
      btnAtmosphere.classList.toggle('active', next);
    });
  }

  function toggleTrails() {
    const next = !engine.showTrails;
    engine.setShowTrails(next);
    btnTrails.classList.toggle('active', next);
  }
  btnTrails.addEventListener('click', toggleTrails);

  function toggleDots() {
    const next = !engine.showDots;
    engine.setShowDots(next);
    btnDots.classList.toggle('active', next);
  }
  if (btnDots) btnDots.addEventListener('click', toggleDots);
  if (btnDebris) btnDebris.addEventListener('click', () => {
    engine.setShowDebris(!engine.showDebris);
    btnDebris.classList.toggle('active', engine.showDebris);
  });

  btnLabels.addEventListener('click', () => {
    const next = !engine.showLabels;
    engine.setShowLabels(next);
    btnLabels.classList.toggle('active', next);
  });

  if (btnAutoFly) {
    btnAutoFly.addEventListener('click', () => {
      const next = !engine.autoFlyToLauncher;
      engine.setAutoFlyToLauncher(next);
      btnAutoFly.classList.toggle('active', next);
    });
  }

  function toggleSlowMo() {
    const next = !engine.cinematicIntercept;
    engine.setCinematicIntercept(next);
    if (btnSlowMo) {
      btnSlowMo.classList.toggle('active', next);
      btnSlowMo.textContent = next ? 'Замедление: ВКЛ' : 'Авто-замедление';
    }
  }
  if (btnSlowMo) btnSlowMo.addEventListener('click', toggleSlowMo);

  // Проверка хлопка перехвата: 'crisp' — одиночный, 'double' — «па-пах», 'heavy' — крупная боевая часть
  window.testInterceptPop = (distKm = 0.8, mode = 'double', pan = 0) => {
    if (!engine.soundEnabled || !engine._ensureRocketAudio()) return;
    engine.interceptAudio.play(distKm, mode === 'heavy' ? 'arrow-2' : 'iron-dome', pan, 1, 1, mode === 'double');
  };

  // Проверка записей перехвата: system — 'iron-dome' | 'davids-sling' | 'arrow-2', mode — 'auto' | 'single' | 'double'
  window.testInterceptWav = (system = 'iron-dome', distKm = 0.8, mode = 'auto', pan = 0) => {
    if (!engine.soundEnabled || !engine._ensureRocketAudio()) return;
    const A = engine.interceptAudio;
    A.ready.then(() => A.play(distKm, system, pan, 1, 1, mode === 'auto' ? null : mode === 'double'));
  };

  // Проверка звуков пуска и двигателя по классам из консоли
  window.testLaunchAndPlume = (classType = 'rocket', distKm = 0.8, pan = 0) => {
    if (!engine.soundEnabled || !engine._ensureRocketAudio()) return;
    engine.plumeAudio.test(classType, distKm, pan);
  };

  // Состояние звуковой подсистемы


  // Звук перехвата: переключатель задержки, строка о последнем перехвате и пробные взрывы
  window.getInterceptAudioStatus = () => {
    const a = engine.interceptAudio;
    return {
      context: engine.audioCtx ? engine.audioCtx.state : 'none',
      soundEnabled: engine.soundEnabled,
      lastIntercept: a ? a.lastStatus : '',
      activeVoices: a ? a.voices.length : 0,
      pendingFronts: a ? a.pool.filter((p) => p.on).length : 0,
      samples: a ? Object.keys(a.samples) : [],
      ambience: engine.ambient ? engine.ambient.status() : null
    };
  };
  window.testInterceptSound = (distKm = 0.4, classType = 'iron-dome', pan = 0) => {
    if (!engine.soundEnabled || !engine._ensureRocketAudio()) return;
    engine.interceptAudio.play(distKm, classType, pan);
  };
  const btnSoundMore = document.getElementById('btnSoundMore');
  if (btnSoundMore) {
    const box = document.createElement('div');
    box.id = 'soundPanel';
    box.hidden = true;
    box.style.cssText = 'position:fixed;z-index:60;min-width:230px;padding:10px 12px;border-radius:10px;background:rgba(10,16,28,.94);border:1px solid rgba(148,163,184,.3);color:#e2e8f0;font-size:12px;display:none;flex-direction:column;gap:8px';
    box.innerHTML = '<label style="display:flex;gap:6px;align-items:center"><input type="checkbox" checked> Задержка звука (скорость звука)</label>' +
      '<div style="color:#94a3b8">Перехватов ещё не было</div><div style="display:flex;gap:4px">' +
      [0.3, 1.5, 5, 12].map((d) => `<button class="cam-btn" data-km="${d}">${d} км</button>`).join('') + '</div>';
    const amb = window.AmbientSettings;
    if (amb) box.insertAdjacentHTML('beforeend', '<label style="display:flex;gap:6px;align-items:center"><input type="checkbox" data-amb="on"> Атмосфера / Шум ветра</label>' +
      '<input type="range" min="0" max="100" step="1" data-amb="volume" aria-label="Громкость ветра">');
    document.body.appendChild(box);
    if (amb) {
      const on = box.querySelector('[data-amb="on"]'), level = box.querySelector('[data-amb="volume"]');
      on.checked = amb.on;
      level.value = amb.volume;
      on.addEventListener('change', () => { amb.setOn(on.checked); if (on.checked) engine._ensureRocketAudio(); });
      level.addEventListener('input', () => amb.setVolume(level.value));
    }
    const check = box.querySelector('input');
    const status = box.children[1];
    check.addEventListener('change', () => { window.INTERCEPT_AUDIO_CONFIG.speedOfSoundEnabled = check.checked; });
    engine.onInterceptSoundStatus = (s) => { status.textContent = s ? 'Последний перехват: ' + s : 'Перехватов ещё не было'; };
    box.addEventListener('click', (e) => { const km = e.target.dataset && e.target.dataset.km; if (km) window.testInterceptSound(+km); });
    btnSoundMore.addEventListener('click', () => {
      const open = box.style.display === 'none';
      box.hidden = !open;
      box.style.display = open ? 'flex' : 'none';
      btnSoundMore.setAttribute('aria-expanded', String(open));
      if (open) {
        const r = btnSoundMore.getBoundingClientRect();
        box.style.left = Math.max(8, Math.min(window.innerWidth - box.offsetWidth - 8, r.left)) + 'px';
        box.style.top = (r.bottom + box.offsetHeight + 8 > window.innerHeight ? r.top - box.offsetHeight - 6 : r.bottom + 6) + 'px';
      }
    });
  }

  if (btnSound) {
    btnSound.addEventListener('click', () => {
      const next = !engine.soundEnabled;
      engine.setSoundEnabled(next);
      btnSound.classList.toggle('active', next);
      btnSound.textContent = next ? 'Звук' : 'Без звука';
      if (next) engine._ensureRocketAudio();
    });
  }

  // Режим чистого экрана (клавиша H)
  function setHudHidden(hidden) {
    hudHidden = !!hidden;
    document.body.classList.toggle('hud-hidden', hudHidden);
    if (btnToggleHud) btnToggleHud.classList.toggle('active', hudHidden);
    if (btnRestoreHud) btnRestoreHud.style.display = hudHidden ? 'inline-flex' : 'none';
  }
  if (btnToggleHud) btnToggleHud.addEventListener('click', () => setHudHidden(!hudHidden));
  if (btnRestoreHud) btnRestoreHud.addEventListener('click', () => setHudHidden(false));

  window.addEventListener(
    'pointerdown',
    () => {
      if (engine.soundEnabled) engine._ensureRocketAudio();
    },
    { once: true }
  );

  // ==================== ТРЕЙЛЕР ====================
  const trailerFadeEl = document.getElementById('trailerFade');
  const trailerLoaderEl = document.getElementById('trailerLoader');
  const trailerLoaderFill = document.getElementById('trailerLoaderFill');
  const trailerLoaderPct = document.getElementById('trailerLoaderPct');
  const setTrailerFade = (dark) => {
    if (trailerFadeEl) trailerFadeEl.classList.toggle('active', !!dark);
  };
  const setTrailerPreload = (loading, pct = 0) => {
    if (trailerLoaderEl) trailerLoaderEl.style.display = loading ? 'flex' : 'none';
    if (trailerLoaderFill) trailerLoaderFill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    if (trailerLoaderPct) trailerLoaderPct.textContent = `${Math.max(0, Math.min(100, pct))}%`;
  };
  const setTrailerUI = (active) => {
    document.body.classList.toggle('trailer-active', active);
    if (!active) {
      setTrailerFade(false);
      setTrailerPreload(false, 0);
    }
    if (trailerOverlay) trailerOverlay.style.display = active ? 'block' : 'none';
    if (btnTrailer) btnTrailer.classList.toggle('active', active);
    if (active && hudHidden) setHudHidden(false);
    document.querySelectorAll('.hud-top, .hud-left, .hud-right, .hud-bottom').forEach((el) => {
      el.style.opacity = active ? '0' : '';
      el.style.pointerEvents = active ? 'none' : '';
    });
  };

  const btnTrailerPrev = document.getElementById('btnTrailerPrev');
  const btnTrailerNext = document.getElementById('btnTrailerNext');
  const trailerChBtns = document.querySelectorAll('.trailer-ch-btn');
  const trailerSpdBtns = document.querySelectorAll('.trailer-spd-btn');

  const updateTrailerChapterUI = (idx) => {
    trailerChBtns.forEach((b) => b.classList.toggle('active', Number(b.dataset.ch) === idx));
  };

  const resetTrailerSpeedUI = () => {
    trailerSpdBtns.forEach((b) => b.classList.toggle('active', Number(b.dataset.tspd) === 1));
  };

  if (btnTrailer) {
    btnTrailer.addEventListener('click', () => {
      if (engine.trailerRunning) {
        engine.stopTrailer();
      } else {
        if (engine.soundEnabled) engine._ensureRocketAudio();
        setTrailerUI(true);
        resetTrailerSpeedUI();
        engine.startTrailer(
          (caption, chIdx) => {
            if (trailerCaption) trailerCaption.textContent = caption;
            updateTrailerChapterUI(chIdx);
          },
          () => {
            setTrailerUI(false);
            resetTrailerSpeedUI();
          },
          (dark) => {
            setTrailerFade(dark);
          },
          (loading, pct) => {
            setTrailerPreload(loading, pct);
          }
        );
      }
    });
  }

  // «Power»: кинематографичный прогон «Шахаб-3» против «Хец-3» на реальной симуляции
  const btnPower = document.getElementById('btnPower');
  const onPowerState = (active, ts) => {
    if (btnPower) btnPower.classList.toggle('active', !!active);
    document.querySelectorAll('[data-timescale]').forEach((b) => {
      b.classList.toggle('active', !active && Number(b.dataset.timescale) === ts);
    });
  };
  // Под кнопкой — выбор сценария: 1 «Шахаб-3»/«Хец-3», 2 «Гадр»/«Хец-2», 3 РСЗО/«Железный купол»
  const powerMenu = document.getElementById('powerMenu');
  const setPowerMenu = (open) => {
    if (!powerMenu || !btnPower) return;
    powerMenu.hidden = !open;
    btnPower.setAttribute('aria-expanded', open ? 'true' : 'false');
    btnPower.classList.toggle('menu-open', open);
    if (!open) return;
    const r = btnPower.getBoundingClientRect();
    const mw = powerMenu.offsetWidth;
    const mh = powerMenu.offsetHeight;
    const left = Math.max(8, Math.min(window.innerWidth - mw - 8, r.left + r.width / 2 - mw / 2));
    const below = r.bottom + 6;
    const top = below + mh <= window.innerHeight - 8 ? below : Math.max(8, r.top - mh - 6);
    powerMenu.style.left = left + 'px';
    powerMenu.style.top = top + 'px';
  };
  if (btnPower) {
    btnPower.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (engine.powerRunning) {
        setPowerMenu(false);
        engine.stopPower('user');
      } else {
        setPowerMenu(!!powerMenu && powerMenu.hidden);
      }
    });
  }
  if (powerMenu) {
    powerMenu.addEventListener('click', (ev) => {
      const opt = ev.target.closest('.power-opt');
      if (!opt) return;
      setPowerMenu(false);
      if (engine.powerRunning) return;
      if (engine.soundEnabled) engine._ensureRocketAudio();
      if (opt.dataset.power === '4') engine.runPower4();
      else if (opt.dataset.power === '5') window.runPower5();
      else engine.startPower(onPowerState, Number(opt.dataset.power) || 1);
    });
    document.addEventListener('pointerdown', (ev) => {
      if (!powerMenu.hidden && !powerMenu.contains(ev.target) && ev.target !== btnPower) setPowerMenu(false);
    });
    window.addEventListener('resize', () => setPowerMenu(false));
  }

  let power5Hud = false; // интерфейс спрятал трейлер Power 5, а не пользователь
  engine.onPower4State = (active, kind) => {
    if (btnPower) btnPower.classList.toggle('active', !!active);
    if (active && kind === 5 && !hudHidden) {
      setHudHidden(true);
      if (btnRestoreHud) btnRestoreHud.style.display = 'none'; // в кадре нет и этой кнопки: интерфейс вернёт касание
      power5Hud = true;
    } else if (!active && power5Hud) {
      power5Hud = false;
      setHudHidden(false);
    }
  };
  // касание или щелчок во время трейлера возвращает интерфейс, сцена идёт дальше
  window.addEventListener('pointerdown', () => {
    if (!power5Hud) return;
    power5Hud = false;
    setHudHidden(false);
  });
  // Быстрый перезапуск из консоли: runPower4({ includeCodaBurst: false, autoCamera: true })
  window.runPower4 = (opts) => {
    if (engine.soundEnabled) engine._ensureRocketAudio();
    engine.runPower4(opts);
  };

  if (btnTrailerPrev) btnTrailerPrev.addEventListener('click', () => engine.stepTrailerChapter(-1));
  if (btnTrailerNext) btnTrailerNext.addEventListener('click', () => engine.stepTrailerChapter(1));
  trailerChBtns.forEach((btn) => {
    btn.addEventListener('click', () => engine.jumpTrailerChapter(Number(btn.dataset.ch)));
  });
  trailerSpdBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const spd = Number(btn.dataset.tspd) || 1;
      engine.setTrailerSpeed(spd);
      trailerSpdBtns.forEach((b) => b.classList.toggle('active', b === btn));
    });
  });
  if (btnStopTrailer) btnStopTrailer.addEventListener('click', () => engine.stopTrailer());

  // ==================== СПРАВКА ====================
  const toggleHelp = (show) => {
    if (!helpModal) return;
    helpModal.style.display = show ? 'flex' : 'none';
    if (btnHelp) btnHelp.classList.toggle('active', show);
  };
  if (btnHelp) btnHelp.addEventListener('click', () => toggleHelp(helpModal.style.display === 'none'));
  if (btnCloseHelp) btnCloseHelp.addEventListener('click', () => toggleHelp(false));
  if (btnStartOk) btnStartOk.addEventListener('click', () => toggleHelp(false));
  if (helpModal) {
    helpModal.addEventListener('click', (e) => {
      if (e.target === helpModal) toggleHelp(false);
    });
  }

  // ==================== ЗАЛП, ПУСК, ВРЕМЯ ====================
  let launchMultiplier = 1;
  document.querySelectorAll('[data-launch-mult]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-launch-mult]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const val = Number(btn.dataset.launchMult);
      launchMultiplier = Number.isFinite(val) && val > 0 ? val : 1;
      if (btnSalvo) {
        btnSalvo.textContent = launchMultiplier > 1 ? `Залп всех ×${launchMultiplier}` : 'Залп всех';
      }
    });
  });

  document.querySelectorAll('.sim-btn[data-threat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      engine.launchThreatBurst(btn.dataset.threat, launchMultiplier, 0.45, true);
    });
  });

  document.querySelectorAll('[data-place-threat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.placeThreat;
      const isSame =
        engine.placementMode &&
        engine.placementMode.category === 'threat' &&
        engine.placementMode.presetKey === key;
      if (isSame) {
        engine.cancelPlacementMode();
      } else {
        if (!engine.showThreatLauncherMarkers) {
          engine.setShowThreatLauncherMarkers(true);
          if (btnMarkThreatLaunchers) btnMarkThreatLaunchers.classList.add('active');
        }
        engine.startThreatPlacementMode(key);
      }
    });
  });

  btnSalvo.addEventListener('click', () => engine.launchSalvo(launchMultiplier));

  function applyTimeScale(val) {
    const safeVal = Number.isFinite(val) ? val : 1;
    if (safeVal > 0) lastNonZeroTimeScale = safeVal;
    document.querySelectorAll('[data-timescale]').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.timescale) === safeVal);
    });
    engine.setTimeScale(safeVal);
  }

  document.querySelectorAll('[data-timescale]').forEach((btn) => {
    btn.addEventListener('click', () => applyTimeScale(Number(btn.dataset.timescale)));
  });

  function clearSceneAndLog() {
    engine.clearSimulation();
    telemetryLogEl.innerHTML =
      '<div class="log-empty">Небо и журнал очищены. Запустите цель внизу экрана или выберите сценарий слева.</div>';
  }

  if (btnClearLog) btnClearLog.addEventListener('click', clearSceneAndLog);
  if (btnClearSkyQuick) btnClearSkyQuick.addEventListener('click', clearSceneAndLog);
  if (btnResetScene) btnResetScene.addEventListener('click', clearSceneAndLog);
  if (btnResetStats) btnResetStats.addEventListener('click', () => engine.resetStats());

  // ==================== РАЗМЕЩЕНИЕ ПВО И МАРКЕРЫ ====================
  if (btnAddDefense && addDefensePicker) {
    btnAddDefense.addEventListener('click', () => {
      const isOpen = addDefensePicker.style.display !== 'none';
      if (isOpen) {
        addDefensePicker.style.display = 'none';
        btnAddDefense.classList.remove('active');
        engine.cancelPlacementMode();
      } else {
        addDefensePicker.style.display = 'flex';
        btnAddDefense.classList.add('active');
      }
    });
  }

  if (btnToggleAllDef) {
    btnToggleAllDef.addEventListener('click', () => {
      const anyActive = engine.systems.some((s) => engine.visibleLayers[s.id]);
      engine.setAllDefenseSystemsEnabled(!anyActive);
    });
  }

  document.querySelectorAll('.picker-btn[data-place-type]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const typeId = btn.dataset.placeType;
      if (!engine.showBatteryMarkers) {
        engine.setShowBatteryMarkers(true);
        if (btnMarkBatteries) btnMarkBatteries.classList.add('active');
      }
      engine.startPlacementMode(typeId);
    });
  });

  if (btnAddThreat && addThreatPicker) {
    btnAddThreat.addEventListener('click', () => {
      const open = addThreatPicker.style.display !== 'none';
      if (open) {
        addThreatPicker.style.display = 'none';
        btnAddThreat.classList.remove('active');
        engine.cancelPlacementMode();
      } else {
        addThreatPicker.style.display = 'flex';
        btnAddThreat.classList.add('active');
      }
    });
  }

  if (btnCancelPlace) btnCancelPlace.addEventListener('click', () => engine.cancelPlacementMode());
  if (btnCancelPlaceThreat) btnCancelPlaceThreat.addEventListener('click', () => engine.cancelPlacementMode());
  if (btnBannerCancel) btnBannerCancel.addEventListener('click', () => engine.cancelPlacementMode());

  const btnMarkBatteriesLabel = document.getElementById('btnMarkBatteriesLabel');
  const btnMarkThreatLaunchersLabel = document.getElementById('btnMarkThreatLaunchersLabel');
  function updateMarkerToggleButtons() {
    if (btnMarkBatteries) btnMarkBatteries.classList.toggle('active', !!engine.showBatteryMarkers);
    if (btnMarkBatteriesLabel) {
      btnMarkBatteriesLabel.textContent = engine.showBatteryMarkers ? 'Метки ПВО: ВКЛ' : 'Метки ПВО: ВЫКЛ';
    }
    if (btnMarkThreatLaunchers) btnMarkThreatLaunchers.classList.toggle('active', !!engine.showThreatLauncherMarkers);
    if (btnMarkThreatLaunchersLabel) {
      btnMarkThreatLaunchersLabel.textContent = engine.showThreatLauncherMarkers ? 'Метки ПУ: ВКЛ' : 'Метки ПУ: ВЫКЛ';
    }
  }

  if (btnMarkBatteries) {
    btnMarkBatteries.addEventListener('click', () => {
      window._placementAutoDefenseMarkers = false;
      engine.setShowBatteryMarkers(!engine.showBatteryMarkers);
      updateMarkerToggleButtons();
      if (defenseViewMode === 'detail') renderDefenseDetail();
    });
  }

  if (btnMarkThreatLaunchers) {
    btnMarkThreatLaunchers.addEventListener('click', () => {
      window._placementAutoThreatMarkers = false;
      engine.setShowThreatLauncherMarkers(!engine.showThreatLauncherMarkers);
      updateMarkerToggleButtons();
    });
  }
  updateMarkerToggleButtons();

  // ==================== ГОРЯЧИЕ КЛАВИШИ (Space / H / T / B / ESC) ====================
  // Отпускание пробела тоже гасим, иначе кнопка в фокусе (например, «Сверху») нажалась бы и сменила ракурс
  window.addEventListener('keyup', (e) => {
    if (e.code !== 'Space') return;
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    e.preventDefault();
  });
  window.addEventListener('keydown', (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    if (engine.trailerRunning) {
      if (e.code === 'Escape') engine.stopTrailer();
      return;
    }

    if (e.code === 'Space') {
      // Только пауза/продолжить: без прокрутки страницы, без нажатия кнопки в фокусе, камера и слежение не меняются
      e.preventDefault();
      if (e.repeat) return;
      if (engine.timeScale === 0) {
        applyTimeScale(lastNonZeroTimeScale || 1);
      } else {
        applyTimeScale(0);
      }
    } else if (e.code === 'KeyH') {
      setHudHidden(!hudHidden);
    } else if (e.code === 'KeyT') {
      toggleTrails();
    } else if (e.code === 'KeyB') {
      if (!e.repeat) engine.toggleStageFollow();
    } else if (e.code === 'Digit1' || e.code === 'Digit2') {
      const map = { Digit1: 'iso', Digit2: 'top' };
      const preset = map[e.code];
      document.querySelectorAll('.cam-btn[data-preset]').forEach((b) => {
        b.classList.toggle('active', b.dataset.preset === preset);
      });
      engine.setCameraPreset(preset);
    } else if (e.code === 'Escape') {
      if (powerMenu && !powerMenu.hidden) {
        setPowerMenu(false);
      } else if (engine.powerRunning) {
        engine.stopPower('user');
      } else if (engine.power4 && engine.power4.active) {
        engine.clearSimulation();
      } else if (helpModal && helpModal.style.display !== 'none') {
        toggleHelp(false);
      } else if (engine.placementMode) {
        engine.cancelPlacementMode();
      } else if (engine.focusedThreatId) {
        engine.unfollowThreat();
      }
    }
  });

  // ==================== СТАРТОВОЕ МЕНЮ (F5) + НАСТРОЙКА КПД ПВО + 3D-ГОРЫ + АТМОСФЕРА ====================
  const startMenuOverlay = document.getElementById('startMenuOverlay');
  const btnStartSim = document.getElementById('btnStartSim');
  const btnOpenMenu = document.getElementById('btnOpenMenu');
  const btnTerrain3D = document.getElementById('btnTerrain3D');
  const btnAtmosphereTop = document.getElementById('btnAtmosphere');
  const btnCloudsTop = document.getElementById('btnClouds');
  const btnHazeTop = document.getElementById('btnHaze');
  const smToggleHaze = document.getElementById('smToggleHaze');
  const smVisHazeLabel = document.getElementById('smVisHazeLabel');
  const smHazeState = document.getElementById('smHazeState');
  const btnBordersTop = document.getElementById('btnBorders');
  const btnLayersMenu = document.getElementById('btnLayersMenu');
  const layersDropdown = document.getElementById('layersDropdown');
  const btnResetStatsInline = document.getElementById('btnResetStatsInline');
  const smToggleAtmo = document.getElementById('smToggleAtmo');
  const smToggleTerrain = document.getElementById('smToggleTerrain');
  const smToggleBorders = document.getElementById('smToggleBorders');
  const smToggleClouds = document.getElementById('smToggleClouds');
  const smVisAtmoLabel = document.getElementById('smVisAtmoLabel');
  const smVisTerrainLabel = document.getElementById('smVisTerrainLabel');
  const smVisBordersLabel = document.getElementById('smVisBordersLabel');
  const smVisCloudsLabel = document.getElementById('smVisCloudsLabel');
  const smAtmoState = document.getElementById('smAtmoState');
  const smTerrainState = document.getElementById('smTerrainState');
  const smBordersState = document.getElementById('smBordersState');
  const smCloudsState = document.getElementById('smCloudsState');
  const smPkAll = document.getElementById('smPkAll');
  const smPkAllVal = document.getElementById('smPkAllVal');
  let startWithTemplate = true;

  if (btnResetStatsInline) {
    btnResetStatsInline.addEventListener('click', () => engine.resetStats());
  }

  const btnActiveTargetsCount = document.getElementById('btnActiveTargetsCount');
  if (btnActiveTargetsCount) {
    btnActiveTargetsCount.addEventListener('click', () => {
      const aliveThreats = (engine.threats || []).filter((t) => t.alive);
      if (!aliveThreats.length) return;
      const curIdx = aliveThreats.findIndex((t) => t.id === engine.focusedThreatId);
      const next = aliveThreats[(curIdx + 1) % aliveThreats.length];
      if (next) engine.followThreat(next.id);
    });
  }

  if (btnLayersMenu && layersDropdown) {
    btnLayersMenu.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !layersDropdown.classList.contains('open');
      layersDropdown.classList.toggle('open', willOpen);
      btnLayersMenu.classList.toggle('active', willOpen);
      btnLayersMenu.textContent = willOpen ? 'Слои ›' : '‹ Слои';
      btnLayersMenu.title = willOpen
        ? 'Свернуть слои обратно вправо'
        : 'Выдвинуть слои влево в верхнюю панель';
    });
  }

  // «Облака 2»: свой переключатель, не связанный с прежними облаками
  const btnClouds2 = document.getElementById('btnClouds2');
  const smToggleClouds2 = document.getElementById('smToggleClouds2');
  if (btnClouds2) btnClouds2.addEventListener('click', () => { engine.setShowClouds2(!engine.showClouds2); keepClouds(); syncVisualToggles(); });
  if (smToggleClouds2) smToggleClouds2.addEventListener('change', () => { engine.setShowClouds2(smToggleClouds2.checked); keepClouds(); syncVisualToggles(); });

  // Какие облака включены, запоминается между входами
  let savedClouds = null;
  try { savedClouds = localStorage.getItem('pvoClouds'); } catch (e) {}
  if (savedClouds === '2') engine.setShowClouds2(true);
  else if (savedClouds === '0') engine.setShowClouds(false);
  const keepClouds = () => { try { localStorage.setItem('pvoClouds', engine.showClouds2 ? '2' : engine.showClouds ? '1' : '0'); } catch (e) {} };

  function syncVisualToggles() {
    if (btnClouds2) btnClouds2.classList.toggle('active', !!engine.showClouds2);
    if (smToggleClouds2) smToggleClouds2.checked = !!engine.showClouds2;
    const c2Label = document.getElementById('smVisClouds2Label'), c2State = document.getElementById('smClouds2State');
    if (c2Label) c2Label.classList.toggle('active', !!engine.showClouds2);
    if (c2State) c2State.textContent = engine.showClouds2 ? 'ВКЛ' : 'ВЫКЛ';
    if (btnAtmosphereTop) btnAtmosphereTop.classList.toggle('active', !!engine.showAtmosphere);
    if (btnCloudsTop) btnCloudsTop.classList.toggle('active', !!engine.showClouds);
    if (btnTerrain3D) btnTerrain3D.classList.toggle('active', !!engine.showTerrain3D);
    if (btnBordersTop) btnBordersTop.classList.toggle('active', !!engine.showBorders);
    if (smToggleAtmo) smToggleAtmo.checked = !!engine.showAtmosphere;
    if (smVisAtmoLabel) smVisAtmoLabel.classList.toggle('active', !!engine.showAtmosphere);
    if (smAtmoState) smAtmoState.textContent = engine.showAtmosphere ? 'ВКЛ' : 'ВЫКЛ';
    if (smToggleTerrain) smToggleTerrain.checked = !!engine.showTerrain3D;
    if (smVisTerrainLabel) smVisTerrainLabel.classList.toggle('active', !!engine.showTerrain3D);
    if (smTerrainState) smTerrainState.textContent = engine.showTerrain3D ? 'ВКЛ' : 'ВЫКЛ';
    if (smToggleBorders) smToggleBorders.checked = !!engine.showBorders;
    if (smVisBordersLabel) smVisBordersLabel.classList.toggle('active', !!engine.showBorders);
    if (smBordersState) smBordersState.textContent = engine.showBorders ? 'ВКЛ' : 'ВЫКЛ';
    if (smToggleClouds) smToggleClouds.checked = !!engine.showClouds;
    if (smVisCloudsLabel) smVisCloudsLabel.classList.toggle('active', !!engine.showClouds);
    if (smCloudsState) smCloudsState.textContent = engine.showClouds ? 'ВКЛ' : 'ВЫКЛ';
    if (btnHazeTop) btnHazeTop.classList.toggle('active', !!engine.showHaze);
    if (smToggleHaze) smToggleHaze.checked = !!engine.showHaze;
    if (smVisHazeLabel) smVisHazeLabel.classList.toggle('active', !!engine.showHaze);
    if (smHazeState) smHazeState.textContent = engine.showHaze ? 'ВКЛ' : 'ВЫКЛ';
  }

  if (btnCloudsTop) {
    btnCloudsTop.addEventListener('click', () => {
      engine.setShowClouds(!engine.showClouds);
      keepClouds();
      syncVisualToggles();
    });
  }

  if (btnHazeTop) {
    btnHazeTop.addEventListener('click', () => {
      engine.setShowHaze(!engine.showHaze);
      syncVisualToggles();
    });
  }

  if (smToggleHaze) {
    smToggleHaze.addEventListener('change', () => {
      engine.setShowHaze(smToggleHaze.checked);
      syncVisualToggles();
    });
  }

  if (smToggleClouds) {
    smToggleClouds.addEventListener('change', () => {
      engine.setShowClouds(smToggleClouds.checked);
      keepClouds();
      syncVisualToggles();
    });
  }

  const btnZones = document.getElementById('btnZones');
  if (btnZones) { // защищённые зоны: только вид, на перехваты не влияет; выбор запоминается
    const showZones = (on) => { engine.setShowDefenseZones(on); btnZones.classList.toggle('active', on); };
    try { if (localStorage.getItem('pvoZones') === '0') showZones(false); } catch (_) {}
    btnZones.addEventListener('click', () => {
      const on = !engine.showDefenseZones;
      showZones(on);
      try { localStorage.setItem('pvoZones', on ? '1' : '0'); } catch (_) {}
    });
  }

  if (btnBordersTop) {
    btnBordersTop.addEventListener('click', () => {
      engine.setShowBorders(!engine.showBorders);
      syncVisualToggles();
    });
  }

  if (smToggleBorders) {
    smToggleBorders.addEventListener('change', () => {
      engine.setShowBorders(smToggleBorders.checked);
      syncVisualToggles();
    });
  }

  if (btnTerrain3D) {
    btnTerrain3D.addEventListener('click', () => {
      engine.setShowTerrain3D(!engine.showTerrain3D);
      syncVisualToggles();
    });
  }

  if (smToggleAtmo) {
    smToggleAtmo.addEventListener('change', () => {
      engine.setShowAtmosphere(smToggleAtmo.checked);
      syncVisualToggles();
    });
  }

  if (smToggleTerrain) {
    smToggleTerrain.addEventListener('change', () => {
      engine.setShowTerrain3D(smToggleTerrain.checked);
      syncVisualToggles();
    });
  }

  document.querySelectorAll('.sm-mode-card[data-start-template]').forEach((card) => {
    card.addEventListener('click', () => {
      document.querySelectorAll('.sm-mode-card[data-start-template]').forEach((c) => c.classList.remove('active'));
      card.classList.add('active');
      startWithTemplate = card.dataset.startTemplate === 'with';
    });
  });

  if (smPkAll) {
    smPkAll.addEventListener('input', () => {
      const v = Number(smPkAll.value);
      if (smPkAllVal) smPkAllVal.textContent = `${v}%`;
      engine.setAllSystemsPk(v);
      document.querySelectorAll('.sm-pk-slider[data-pk-sys]').forEach((slider) => {
        slider.value = String(v);
        const valEl = document.querySelector(`.sm-pk-val[data-pk-val="${slider.dataset.pkSys}"]`);
        if (valEl) valEl.textContent = `${v}%`;
      });
    });
  }

  document.querySelectorAll('.sm-pk-slider[data-pk-sys]').forEach((slider) => {
    const sysId = slider.dataset.pkSys;
    const valEl = document.querySelector(`.sm-pk-val[data-pk-val="${sysId}"]`);
    slider.addEventListener('input', () => {
      const v = Number(slider.value);
      if (valEl) valEl.textContent = `${v}%`;
      engine.setSystemPk(sysId, v);
      // Обновляем отображение среднего общего КПД
      const all = Array.from(document.querySelectorAll('.sm-pk-slider[data-pk-sys]')).map((s) => Number(s.value));
      const avg = Math.round(all.reduce((a, b) => a + b, 0) / Math.max(1, all.length));
      if (smPkAll) smPkAll.value = String(avg);
      if (smPkAllVal) smPkAllVal.textContent = `${avg}%`;
    });
  });

  // Время суток: день, закат, ночь (daytime.js). Выбор запоминается между входами
  const DAY_NAMES = { day: 'День', sunset: 'Закат', night: 'Ночь' };
  const btnDayMode = document.getElementById('btnDayMode');
  const setDayMode = (mode, now) => {
    mode = engine.setDayMode(mode, now);
    if (btnDayMode) btnDayMode.textContent = DAY_NAMES[mode];
    document.querySelectorAll('.sm-day button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.day === mode)));
    try { localStorage.setItem(window.DayTime.CONFIG.storageKey, mode); } catch (e) {}
  };
  window.pvoSetDayMode = setDayMode;
  document.querySelectorAll('.sm-day button').forEach((b) => b.addEventListener('click', () => setDayMode(b.dataset.day)));
  if (btnDayMode) btnDayMode.addEventListener('click', () => setDayMode({ day: 'sunset', sunset: 'night', night: 'day' }[engine.dayTime.mode]));
  {
    let saved = null;
    try { saved = localStorage.getItem(window.DayTime.CONFIG.storageKey); } catch (e) {}
    if (saved && saved !== 'day') setDayMode(saved, true);
  }

  // Облачность: значение запоминается между входами, облака за меню перестраиваются сразу
  const smCloudAmount = document.getElementById('smCloudAmount');
  const smCloudAmountVal = document.getElementById('smCloudAmountVal');
  if (smCloudAmount) {
    let saved = null;
    try { saved = localStorage.getItem('pvoCloudAmount'); } catch (e) {}
    if (saved !== null && !Number.isNaN(Number(saved))) smCloudAmount.value = saved;
    let cloudTimer = 0;
    const applyCloudAmount = (now) => {
      const v = Number(smCloudAmount.value);
      if (smCloudAmountVal) smCloudAmountVal.textContent = v === 0 ? 'Ясно' : `${v}%`;
      clearTimeout(cloudTimer);
      cloudTimer = setTimeout(() => engine.setCloudAmount(v), now ? 0 : 220);
      try { localStorage.setItem('pvoCloudAmount', String(v)); } catch (e) {}
    };
    smCloudAmount.addEventListener('input', () => applyCloudAmount(false));
    applyCloudAmount(true);
  }

  // Зерно плёнки (film-grain.js): при каждом входе выключено, сила запоминается
  if (window.FilmGrain) {
    const grain = (engine.filmGrain = new window.FilmGrain(engine.renderer));
    const $g = (id) => document.getElementById(id);
    const showGrain = () => {
      $g('btnGrain').classList.toggle('active', grain.on);
      $g('smVisGrainLabel').classList.toggle('active', grain.on);
      $g('smToggleGrain').checked = grain.on;
      $g('smGrainState').textContent = grain.on ? 'ВКЛ' : 'ВЫКЛ';
      $g('smGrainAmount').value = String(grain.intensity);
      $g('smGrainAmountVal').textContent = grain.intensity.toFixed(2);
    };
    let saved = null;
    try { saved = localStorage.getItem('pvoGrainAmount'); } catch (e) {}
    if (saved !== null && saved !== '' && Number(saved) >= 0 && Number(saved) <= 1) grain.intensity = Number(saved);
    $g('btnGrain').addEventListener('click', () => { grain.on = !grain.on; showGrain(); });
    $g('smToggleGrain').addEventListener('change', () => { grain.on = $g('smToggleGrain').checked; showGrain(); });
    $g('smGrainAmount').addEventListener('input', () => {
      grain.intensity = Number($g('smGrainAmount').value);
      try { localStorage.setItem('pvoGrainAmount', String(grain.intensity)); } catch (e) {}
      showGrain();
    });
    showGrain();
  }

  // Камера: чувствительность, плавность и инверсия (движок сам хранит их в localStorage)
  const camBlock = document.getElementById('smCamBlock');
  if (camBlock && engine.getCameraControls) {
    const fmtCam = (key, v) => (key === 'damping' ? `${Math.round(v * 100)}%` : `×${Number(v).toFixed(2)}`);
    const syncCamUi = (c) => {
      camBlock.querySelectorAll('[data-cam-key]').forEach((inp) => {
        const key = inp.dataset.camKey;
        if (inp.type === 'checkbox') inp.checked = !!c[key];
        else inp.value = String(c[key]);
        const out = camBlock.querySelector(`[data-cam-val="${key}"]`);
        if (out) out.textContent = fmtCam(key, c[key]);
      });
    };
    camBlock.querySelectorAll('[data-cam-key]').forEach((inp) => {
      inp.addEventListener(inp.type === 'checkbox' ? 'change' : 'input', () => {
        const key = inp.dataset.camKey;
        syncCamUi(engine.setCameraControls({ [key]: inp.type === 'checkbox' ? inp.checked : Number(inp.value) }));
      });
    });
    const btnCamReset = document.getElementById('btnCamReset');
    if (btnCamReset) btnCamReset.addEventListener('click', () => syncCamUi(engine.resetCameraControls()));
    syncCamUi(engine.getCameraControls());
  }

  if (btnStartSim && startMenuOverlay) {
    btnStartSim.addEventListener('click', () => {
      document.querySelectorAll('.sm-pk-slider[data-pk-sys]').forEach((slider) => {
        engine.setSystemPk(slider.dataset.pkSys, Number(slider.value));
      });
      if (smToggleAtmo) engine.setShowAtmosphere(smToggleAtmo.checked);
      if (smToggleTerrain) engine.setShowTerrain3D(smToggleTerrain.checked);
      if (smToggleBorders) engine.setShowBorders(smToggleBorders.checked);
      engine.setMenuIdleOrbit(false);
      engine.setMenuLocked(false);
      if (startWithTemplate && engine.systems.length === 0) {
        engine.loadDefaultTemplate();
        if (templateCard) templateCard.style.display = 'none';
      }
      startMenuOverlay.style.display = 'none';
      syncVisualToggles();
      renderLayers();
      renderLauncherEditor();
      if (engine.soundEnabled) engine._ensureRocketAudio();
    });
  }

  if (btnOpenMenu && startMenuOverlay) {
    btnOpenMenu.addEventListener('click', () => {
      syncVisualToggles();
      engine.setMenuLocked(true);
      startMenuOverlay.style.display = 'flex';
    });
  }

  syncVisualToggles();

  // Инициализация (чистый старт без предустановленных ПВО, ПУ и автозапуска)
  const btnLoadTemplate = document.getElementById('btnLoadTemplate');
  const templateCard = document.getElementById('templateCard');
  if (btnLoadTemplate) {
    btnLoadTemplate.addEventListener('click', () => {
      engine.loadDefaultTemplate();
      if (templateCard) templateCard.style.display = 'none';
      renderLayers();
      renderLauncherEditor();
    });
  }

  renderLayers();
  renderLauncherEditor();
  specCardEl.style.display = 'none';
})();
