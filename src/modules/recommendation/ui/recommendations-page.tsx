
'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';

import { createServices } from '@/composition';
import { useMode } from '@/composition/mode-provider';

import { useSharedWeather } from '@/modules/weather/ui/shared-weather';

import type {
  RoundView,
  SettingsDraft,
  GarmentSnapshot,
  FeedbackDraft
} from '@/modules/session';

import { AIRecommendationClientError, type AIRecommendationConditions } from '../ai-client';
import { RefreshCw, ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { demoAssetUrl } from '@/modules/demo';
import type { Garment } from '@/modules/wardrobe';
import { DecisionActions } from '@/modules/wear-log/ui';
import { beijingDate } from '@/shared/domain/beijing-date';
import { ChoiceError, missingPieces } from '../choices';
import { fixedForResult, MissingSupport, SelectionEditor, SelectionSummary } from './selection-editor';
import { WeatherPanel } from '@/modules/weather/ui/weather-panel';
import { RotationControl } from '@/modules/wear-log/rotation-ui';
import { ConditionsPanel } from './conditions-panel';
import { OutfitFlatLay } from './outfit-flat-lay';
import { OutfitGarmentList } from './outfit-garment-list';
import { FeedbackDialog } from './feedback-dialog';
import { FeedbackSavedDialog } from './feedback-saved-dialog';
import type { SceneTag, StyleTag } from '@/shared/domain/tags';

interface ScenarioPreset {
  readonly id: string;
  readonly label: string;
  readonly summary: string;
  readonly styleTags: readonly StyleTag[];
  readonly prefText: string;
  readonly scene: SceneTag;
  readonly customScene: string;
}

const DEMO_SCENARIO_PRESETS: readonly ScenarioPreset[] = [
  {
    id: 'classroom-cafe',
    label: '课堂汇报 + 咖啡馆',
    summary: '简约风 · 利落且方便全天步行',
    styleTags: ['简约风'],
    prefText: '低饱和度浅色系，干净清爽、方便走路',
    scene: '学习',
    customScene: '早上课堂汇报，结束后步行去咖啡馆'
  },
  {
    id: 'business-office',
    label: '清晨商务通勤会议',
    summary: '优雅风 · 藏青西装利落叠穿',
    styleTags: ['优雅风', '简约风'],
    prefText: '想穿藏青西装外套叠穿衬衫与深灰直筒西裤，配正式乐福鞋',
    scene: '上班',
    customScene: '上午写字楼正式会议与客户汇报'
  },
  {
    id: 'autumn-date',
    label: '秋日街拍风衣叠穿',
    summary: '复古风 · 暖中性色风衣层次',
    styleTags: ['复古风', '简约风'],
    prefText: '温润的燕麦色毛衣叠穿卡其风衣，配暖棕色皮鞋',
    scene: '约会',
    customScene: '秋日傍晚咖啡馆与街区散步'
  }
];

type PageOperation =
  | 'generate'
  | 'swap-outfit'
  | 'swap-item'
  | 'feedback-save'
  | 'feedback-swap';

type GarmentStatus = {
  deleted: GarmentSnapshot[];
  paused: GarmentSnapshot[];
};

type OperationTask = {
  kind: PageOperation;
  controller: AbortController;
};

const OPERATION_LABELS: Record<PageOperation, string> = {
  generate: '正在分析衣橱并生成搭配，请稍候…',
  'swap-outfit': '正在为你更换整套搭配…',
  'swap-item': '正在寻找合适的替代单品…',
  'feedback-save': '正在保存反馈…',
  'feedback-swap': '正在根据反馈调整搭配…'
};

export function RecommendationsPage() {
  const { mode, engine } = useMode();
  const [presetNote,setPresetNote] = useState('');
  const [items,setItems] = useState<Garment[]>([]);
  const resultRef = useRef<HTMLDivElement>(null);
  const showResult = () => {
    if (window.matchMedia('(max-width:760px)').matches) {
      requestAnimationFrame(() => resultRef.current?.scrollIntoView({
        block:'start', behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
      }));
    }
  };
  const sharedWeather = useSharedWeather();

  const services = useMemo(
    () => createServices(mode),
    [mode]
  );

  // 推荐条件及当前轮次
  const [settings, setSettings] =
    useState<SettingsDraft>();

  const [roundView, setRoundView] =
    useState<RoundView>({ results: [] });

  const [garmentStatus, setGarmentStatus] =
    useState<GarmentStatus>();

  // 页面状态
  const [initialized, setInitialized] = useState(false);

  const [operation, setOperation] =
    useState<PageOperation | null>(null);

  const [error, setError] = useState('');
  useEffect(() => {
    if (error && resultRef.current && resultRef.current.getBoundingClientRect().top < 0) showResult();
  }, [error]);
  const [operationStartedAt, setOperationStartedAt] = useState(0);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [gap,setGap] = useState<AIRecommendationConditions>();
  const [requestId, setRequestId] = useState('');

  const [swappingGarmentId, setSwappingGarmentId] =
    useState<string | null>(null);

  // 反馈状态
  const [feedbackChoice, setFeedbackChoice] =
    useState<'like' | 'dislike' | null>(null);

  const [feedbackSaved, setFeedbackSaved] =
    useState(false);

  const [feedbackSwapError, setFeedbackSwapError] =
    useState('');

  // 生命周期及同步操作锁
  const lifecycle = useRef(0);
  const mounted = useRef(false);

  const operationLock =
    useRef<OperationTask | null>(null);

  const feedbackVersion = useRef<FeedbackDraft | null>(null);
  const settingsRef = useRef<SettingsDraft | undefined>(undefined);

  const savedSettings = useRef<{ draft: SettingsDraft } | undefined>(undefined);
  const settingsSaveQueue =
    useRef<Promise<void>>(Promise.resolve());

  const busy = operation !== null;
  useEffect(() => {
    if (!busy) return;
    const timer = window.setInterval(() => {
      setElapsedSeconds(Math.floor((performance.now() - operationStartedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [busy, operationStartedAt]);

  const modalOpen =
    feedbackChoice !== null || feedbackSaved;

  const controlsDisabled =
    !initialized || !sharedWeather.ready || sharedWeather.savingCity || busy || modalOpen;

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void services.wardrobe.candidates().then(list => { if (active) setItems(list); })
        .catch(() => { if (active) setError('无法刷新可用单品，请重试。'); });
    };
    const channel = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel('wearwise-' + mode);
    if (channel) channel.onmessage = refresh;
    window.addEventListener('focus', refresh);
    return () => { active = false; channel?.close(); window.removeEventListener('focus',refresh); };
  },[mode,services]);

  // 修改条件：立即更新 UI，并顺序保存。
  const updateSettings = useCallback(
    (next: SettingsDraft, reference?: { id:string; blob:Blob }) => {
      const version = lifecycle.current;

      const saved = savedSettings.current;
      if (!saved) return Promise.resolve();
      if (gap) { setGap(undefined); setError(''); }
      settingsRef.current = next;
      setPresetNote('');
      setSettings(next);

      const save = settingsSaveQueue.current
        .catch(() => undefined)
        .then(async () => {
          await services.session.saveSettingsDraft(next, saved.draft, reference);
          saved.draft = next;
        });

      settingsSaveQueue.current = save;

      void save.catch((cause) => {
        if (
          mounted.current &&
          lifecycle.current === version
        ) {
          if (reference && settingsRef.current?.preference.imageIds.includes(reference.id)) {
            const draft = settingsRef.current;
            const cleaned = { ...draft, preference:{...draft.preference, imageIds:draft.preference.imageIds.filter(i => i !== reference.id)} };
            settingsRef.current = cleaned;
            setSettings(cleaned);
          }
          setError(cause instanceof Error ? cause.message : '推荐条件保存失败，请重试。');
        }
      });

      return save;
    },
    [services,gap]
  );

  // 参考图和草稿一起提交。当前标签页读到的是最后一次成功保存的版本。
  const addPreferenceImage = useCallback(
    async (file: File) => {
      const latest = settingsRef.current;
      if (!latest?.preference.enabled) return;
      if (latest.preference.imageIds.length >= 6) throw new Error('最多上传 6 张参考图。');
      const id = crypto.randomUUID();
      await updateSettings({
        ...latest,
        preference: { ...latest.preference, imageIds:[...latest.preference.imageIds,id] }
      }, { id, blob:file });
    },
    [updateSettings]
  );

  // 删除本次喜好参考图。
  const removePreferenceImage = useCallback(
    async (id: string) => {
      const latest = settingsRef.current;

      if (!latest?.preference.enabled) return;

      await updateSettings({
        ...latest,
        preference: {
          ...latest.preference,
          imageIds: latest.preference.imageIds.filter(
            item => item !== id
          )
        }
      });
    },
    [updateSettings]
  );

  // 读取真实衣物图片。
  const loadImage = useCallback(
    async (id: string) => {
      if (settingsRef.current?.preference.imageIds.includes(id)) await settingsSaveQueue.current.catch(() => undefined);
      return services.wardrobe.image(id);
    },
    [services]
  );

  // 重新读取当前轮次。
  const refreshRound = useCallback(
    async (signal?: AbortSignal) => {
      const version = lifecycle.current;

      signal?.throwIfAborted();

      const [view, candidates] = await Promise.all([services.session.readRound(), services.wardrobe.candidates()]);

      signal?.throwIfAborted();

      if (
        mounted.current &&
        lifecycle.current === version
      ) {
        feedbackVersion.current = view.feedbackDraft ?? null;
        setRoundView(view);
        setItems(candidates);
        setGarmentStatus(undefined);
      }

      let status: GarmentStatus | undefined;

      if (view.current) {
        status = await services.session.resultStatus(
          view.current
        );
      }

      signal?.throwIfAborted();

      if (
        mounted.current &&
        lifecycle.current === version
      ) {
        setGarmentStatus(status);
      }

      return view;
    },
    [services]
  );

  // 页面初始化及生命周期管理。
  useEffect(() => {
    mounted.current = true;

    const version = ++lifecycle.current;

    setInitialized(false);
    setOperation(null);
    setRequestId('');
    setSwappingGarmentId(null);
    setFeedbackChoice(null);
    setFeedbackSaved(false);
    setFeedbackSwapError('');
    setError('');
    setSettings(undefined);

    setRoundView({ results: [] });
    setGarmentStatus(undefined);

    settingsRef.current = undefined;
    savedSettings.current = undefined;
    settingsSaveQueue.current = Promise.resolve();

    const isActive = () =>
      mounted.current &&
      lifecycle.current === version;

    const initialize = async () => {
      try {
        const [
          draft,
          view,
          candidates
        ] = await Promise.all([
          services.session.getSettingsDraft(),
          services.session.readRound(),
          services.wardrobe.candidates()
        ]);

        if (!isActive()) return;

        let status: GarmentStatus | undefined;

        if (view.current) {
          status = await services.session.resultStatus(
            view.current
          );
        }

        if (!isActive()) return;

        settingsRef.current = draft;
        savedSettings.current = { draft };

        setSettings(draft);
        setItems(candidates);
        feedbackVersion.current = view.feedbackDraft ?? null;
        setRoundView(view);

        setGarmentStatus(status);

        // 只恢复属于当前搭配的未提交反馈。
        const feedbackDraft = view.feedbackDraft;

        if (
          feedbackDraft?.choice &&
          feedbackDraft.roundId === view.round?.roundId &&
          feedbackDraft.resultId === view.current?.id
        ) {
          setFeedbackChoice(feedbackDraft.choice);
        }

        setInitialized(true);

      } catch (e) {
        if (!isActive()) return;

        setError(
          e instanceof Error
            ? e.message
            : '无法恢复上次的推荐状态，请刷新重试。'
        );
      }
    };

    void initialize();

    // 离开页面时取消尚未完成的推荐操作。
    return () => {
      mounted.current = false;
      lifecycle.current++;

      operationLock.current?.controller.abort();
      operationLock.current = null;

      services.dispose();
    };
  }, [services]);

  // 所有推荐和反馈操作共享同一个同步锁。
  const beginOperation = (
    kind: PageOperation
  ): OperationTask | null => {
    if (
      !mounted.current ||
      operationLock.current !== null
    ) {
      return null;
    }

    const task: OperationTask = {
      kind,
      controller: new AbortController()
    };

    operationLock.current = task;
    setGap(undefined);
    setOperationStartedAt(performance.now());
    setElapsedSeconds(0);
    setRequestId('');
    setOperation(kind);

    return task;
  };

  // 检查任务是否仍然有效。
  const isCurrentOperation = (
    task: OperationTask
  ) => {
    return (
      mounted.current &&
      operationLock.current === task &&
      !task.controller.signal.aborted
    );
  };

  // 仅允许任务释放自己的操作锁。
  const endOperation = (
    task: OperationTask
  ) => {
    if (operationLock.current !== task) return;

    operationLock.current = null;

    if (mounted.current) {
      setOperation(null);
    }
  };

  // 已提交成功的结果，读取失败时不能当作生成失败。
  const refreshCommitted = async (
    task: OperationTask
  ) => {
    try {
      await refreshRound(task.controller.signal);
    } catch {
      if (isCurrentOperation(task)) {
        setError(
          '结果已保存，但页面刷新失败，请重新加载页面。'
        );
      }
    }
  };

  // 生成穿搭：只有提交成功才开始新一轮。
  const generate = async () => {
    if (!initialized || modalOpen) return;
    setPresetNote('');

    const draft = settingsRef.current;
    const request = {
      preference:draft?.preference.enabled ? draft.preference : undefined,
      scene:draft?.scene.enabled ? draft.scene : undefined, selection:draft?.selection
    };
    const task = beginOperation('generate');

    if (!task) return;

    setError('');

    try {
      await settingsSaveQueue.current;
      await sharedWeather.waitForCity();

      task.controller.signal.throwIfAborted();

      const result =
        await services.recommendationCore.generateNewRound({
          expectedDraft:settingsRef.current, expectedFeedback:feedbackVersion.current,
          expectedCity:sharedWeather.city, expectedRevision:roundView.round?.revision ?? 0,
          expectedEngine:engine, signal: task.controller.signal
        });

      if (!isCurrentOperation(task)) return;

      if (result.status !== 'committed') {
        setGap(request);
        setError(result.message);
        return;
      }

      setFeedbackChoice(null);
      setFeedbackSaved(false);
      setFeedbackSwapError('');

      await refreshCommitted(task);
      showResult();

    } catch (e) {
      if (!isCurrentOperation(task)) return;

      if ((e instanceof ChoiceError || e instanceof AIRecommendationClientError) && e.code === 'MISSING_PIECES') setGap(request);
      setError(e instanceof Error ? e.message : '生成失败，请重试。');
      if (e instanceof AIRecommendationClientError && e.requestId && e.status !== 422) setRequestId(e.requestId);
    } finally {
      endOperation(task);
    }
  };

  // 换一套：沿用本轮已经应用的条件和反馈。
  const swapOutfit = async () => {
    if (!roundView.current || modalOpen) return;

    const task = beginOperation('swap-outfit');

    if (!task) return;

    setError('');

    try {
      const result =
        await services.recommendationCore.swapOutfit({
          expectedResultId:roundView.current?.id ?? null,
          expectedEngine:engine, signal: task.controller.signal
        });

      if (!isCurrentOperation(task)) return;

      if (result.status !== 'committed') {
        setError(result.message);
        return;
      }

      await refreshCommitted(task);

    } catch (e) {
      if (!isCurrentOperation(task)) return;

      setError(
        e instanceof Error
          ? e.message
          : '换一套失败，请重试。'
      );
    } finally {
      endOperation(task);
    }
  };

  // 换掉指定单品。
  const swapItem = async (
    garmentId: string
  ) => {
    if (!roundView.current || modalOpen) return;

    const task = beginOperation('swap-item');

    if (!task) return;

    setSwappingGarmentId(garmentId);
    setError('');

    try {
      const result =
        await services.recommendationCore.swapItem(
          garmentId,
          { expectedEngine:engine, signal: task.controller.signal, expectedResultId:roundView.current?.id ?? null }
        );

      if (!isCurrentOperation(task)) return;

      if (result.status !== 'committed') {
        setError(result.message);
        return;
      }

      await refreshCommitted(task);

    } catch (e) {
      if (!isCurrentOperation(task)) return;

      setError(
        e instanceof Error
          ? e.message
          : '替换单件失败，请重试。'
      );
    } finally {
      if (isCurrentOperation(task)) {
        setSwappingGarmentId(null);
      }

      endOperation(task);
    }
  };

  // 打开反馈弹窗。
  const openFeedback = (
    choice: 'like' | 'dislike'
  ) => {
    if (
      !roundView.current ||
      !roundView.round ||
      operationLock.current ||
      modalOpen
    ) {
      return;
    }

    setFeedbackSwapError('');
    setFeedbackChoice(choice);
  };

  // 保存尚未提交的反馈草稿。
  const updateFeedbackDraft = useCallback(
    async (
      draft: Omit<FeedbackDraft, 'updatedAt'>
    ) => {
      const version = lifecycle.current;

      const next = await services.session.saveFeedbackDraft(draft,feedbackVersion.current);
      feedbackVersion.current = next;

      if (
        mounted.current &&
        lifecycle.current === version
      ) {
        setRoundView(previous => ({
          ...previous,
          feedbackDraft: next
        }));
      }
    },
    [services]
  );

  // 正式提交反馈。
  const submitFeedback = async (
    input: {
      requestId: string;
      choice: 'like' | 'dislike';
      reason: string;
      scope: 'once' | 'permanent';
    }
  ) => {
    if (!roundView.current || !roundView.round) {
      throw new Error(
        '当前搭配不存在，请刷新后重试。'
      );
    }

    const task = beginOperation('feedback-save');

    if (!task) {
      throw new Error(
        '当前有其他操作正在执行，请稍后重试。'
      );
    }

    setError('');

    try {
      const savedRound =
        await services.session.saveFeedback({
          expectedDraft:feedbackVersion.current,
          expectedRoundId: roundView.round.roundId,
          resultId: roundView.current.id,
          choice: input.choice,
          reason: input.reason,
          scope: input.scope,
          requestId: input.requestId
        });

      // 保存事务可能已经完成，但页面已经离开。
      if (!isCurrentOperation(task)) return;

      // 数据库写入成功后立即确认成功。
      setRoundView(previous => ({
        ...previous,
        round: savedRound,
        feedbackDraft: undefined
      }));

      setFeedbackChoice(null);
      setFeedbackSaved(true);
      setFeedbackSwapError('');

      try {
        await refreshRound(task.controller.signal);
      } catch {
        if (isCurrentOperation(task)) {
          setError(
            '反馈已保存，但页面刷新失败，请重新加载。'
          );
        }
      }

    } finally {
      endOperation(task);
    }
  };

  // 取消反馈：只清除未提交草稿。
  const cancelFeedback = async () => {
    const version = lifecycle.current;

    if (operationLock.current) {
      throw new Error('当前操作尚未完成。');
    }

    await services.session.clearFeedbackDraft(feedbackVersion.current);
    feedbackVersion.current = null;

    if (
      !mounted.current ||
      lifecycle.current !== version
    ) {
      return;
    }

    setRoundView(previous => ({
      ...previous,
      feedbackDraft: undefined
    }));

    setFeedbackChoice(null);
  };

  // 根据已保存的反馈重新推荐。
  const swapByFeedback = async () => {
    if (!feedbackSaved) return;

    const task = beginOperation('feedback-swap');

    if (!task) return;

    setFeedbackSwapError('');
    setError('');

    try {
      const result =
        await services.recommendationCore.feedbackSwap({
          expectedResultId:roundView.current?.id ?? null,
          expectedEngine:engine, signal: task.controller.signal
        });

      if (!isCurrentOperation(task)) return;

      if (result.status !== 'committed') {
        setFeedbackSwapError(result.message);
        return;
      }

      setFeedbackSaved(false);

      await refreshCommitted(task);

    } catch (e) {
      if (!isCurrentOperation(task)) return;

      setFeedbackSwapError(
        e instanceof Error
          ? e.message
          : '根据反馈更换失败，请重试。'
      );
    } finally {
      endOperation(task);
    }
  };

  // 快捷场景不改变记忆、天气授权。保留用户要求与已关闭的参考图，涉及图片或云端时只填草稿。
  const applyScenarioPreset = async (preset: ScenarioPreset) => {
    const base = settingsRef.current;
    if (!base || controlsDisabled) return;
    const pref = base.preference;
    const hasPictures = pref.imageIds.length > 0;
    const previousPreset = pref.enabled && DEMO_SCENARIO_PRESETS.some(p =>
      p.prefText === pref.text && JSON.stringify(p.styleTags) === JSON.stringify(pref.styleTags));
    const preserve = hasPictures || (!previousPreset && (!!pref.text || !!pref.styleTags.length));
    const next:SettingsDraft = {
      ...base,
      preference: preserve ? pref : { enabled:true, imageIds:[], styleTags:[...preset.styleTags], text:preset.prefText },
      scene:{enabled:true, selected:preset.scene, custom:preset.customScene},
      updatedAt:new Date().toISOString()
    };
    try {
      await updateSettings(next);
      if (settingsRef.current!==next || !mounted.current) return;
      if (preserve || (engine!=='local' && engine!=='device')) {
        const retained = preserve ? (pref.enabled?'已保留你的本次喜好。':'本次喜好仍然关闭。') : '';
        setPresetNote('已选择「'+preset.label+'」。'+retained+'确认条件后点「生成穿搭」。');
        return;
      }
      await generate();
    } catch { /* 草稿保存失败已在 updateSettings 告知用户，保留现有搭配。 */ }
  };

  const current = roundView.current;
  const applied = roundView.round?.applied;
  const appliedConditions = {
    selection:applied?.selection, preference:applied?.preference ?? undefined, scene:applied?.scene ?? undefined
  };
  const missing = missingPieces(items);
  const inactivePreference = !!settings && !settings.preference.enabled &&
    Boolean(settings.preference.text || settings.preference.imageIds.length || settings.preference.styleTags.length);
  const pending = settings && applied && (
    applied.memory !== settings.memory || !!applied.weather !== settings.weather ||
    (applied.weather && applied.weather.city !== sharedWeather.city) ||
    JSON.stringify(applied.selection) !== JSON.stringify(settings.selection) ||
    (settings.preference.enabled ? settings.preference.text.trim() : '') !== (applied.preference?.text ?? '') ||
    JSON.stringify(settings.preference.enabled ? settings.preference.imageIds : []) !== JSON.stringify(applied.preference?.imageIds ?? []) ||
    JSON.stringify(settings.preference.enabled ? settings.preference.styleTags : []) !== JSON.stringify(applied.preference?.styleTags ?? []) ||
    (settings.scene.enabled ? settings.scene.selected : null) !== (applied.scene?.selected ?? null) ||
    (settings.scene.enabled ? settings.scene.custom.trim() : '') !== (applied.scene?.custom ?? '')
  );

  return (
    <>
      <div className="page-heading ww-recommend-title">
        <div><span className="section-kicker">OUTFITS FOR YOU</span>
          <h1>穿搭推荐<span className="heading-dot">.</span></h1>
        </div>
        <div><h2>天气参考</h2><WeatherPanel/></div>
      </div>

      <div className="ww-recommend" data-settings-loaded={settings !== undefined}>
        <aside className="ww-compose" id="compose">
          {settings ? <>
            <label className="ww-quick">本次穿搭要求
              <textarea value={settings.preference.enabled ? settings.preference.text : ''} maxLength={500}
                disabled={controlsDisabled}
                readOnly={inactivePreference}
                placeholder={inactivePreference ? '这些要求已关闭。点下方按钮恢复。' : '例如，今天要汇报，不想穿小白鞋'}
                onChange={event => void updateSettings({ ...settings,
                  preference:{ ...settings.preference, enabled:true, text:event.target.value }})}/>
            </label>
            {inactivePreference && <button type="button" className="ww-link" disabled={controlsDisabled}
              onClick={() => void updateSettings({...settings,preference:{...settings.preference,enabled:true}})}>
              开启已保留的本次喜好{settings.preference.imageIds.length > 0 && '（含 ' + settings.preference.imageIds.length + ' 张图）'}
            </button>}
            <a className="ww-link ww-advanced-link" href="#more-conditions">更多条件</a>
            <SelectionEditor items={items} load={loadImage} selection={settings.selection} disabled={controlsDisabled}
              conditions={{ preference:settings.preference.enabled ? settings.preference : undefined, scene:settings.scene.enabled ? settings.scene : undefined }}
              change={selection => void updateSettings({ ...settings, selection })}/>
            <button type="button" className="ww-primary ww-generate" disabled={controlsDisabled} onClick={() => void generate()}>
              {operation === 'generate' ? '正在生成…' : '生成穿搭'}<ArrowRight size={16}/>
            </button>
            {presetNote && <p role="status" className="ww-caption">{presetNote}</p>}
            {pending && <p className="ww-warning">条件有修改，生成后生效。换一套仍沿用当前条件。</p>}
            {(engine === 'cloud' || engine === 'byok') && <p className="ww-caption">生成会将候选单品和已开启的条件发给云端模型。</p>}
            {mode === 'demo' && <div className="ww-presets" aria-label="一键体验典型穿搭场景">
              <span>试试这些场景</span>
              <div>{DEMO_SCENARIO_PRESETS.map(preset =>
                <button key={preset.id} type="button" title={preset.summary} disabled={controlsDisabled}
                  onClick={() => void applyScenarioPreset(preset)}>{preset.label}</button>)}</div>
            </div>}
          </> : <p>正在恢复设置…</p>}
        </aside>
        <aside className="ww-advanced" id="more-conditions">
          {settings && <RotationControl services={services} disabled={controlsDisabled} memory={settings.memory} compact/>}
          {settings && <ConditionsPanel settings={settings} onChange={updateSettings} onAddImage={addPreferenceImage}
            onRemoveImage={removePreferenceImage} loadImage={loadImage}/>}
          <a className="ww-link ww-mobile-only" href="#compose">返回生成穿搭 ↑</a>
        </aside>
        <div ref={resultRef} className="outfit-panel ww-results">
          {error && (
            <div role="alert">
              <p>{error}</p>
              {gap && <MissingSupport wardrobe={services.wardrobe} conditions={gap}/>}
              {requestId && <small>请求编号 {requestId}</small>}
            </div>
          )}

          {!current && !busy && (
            <div className={'outfit-empty'+(mode==='demo'?' editorial-empty':'')}>
              {mode==='demo' && <img src={demoAssetUrl('refs/16_look_business.jpg')} alt="示例衣橱的通勤穿搭"/>}
              <div>
              <h3>还没有穿搭推荐</h3>

              <p>
                {missing ? '还缺可用的' + missing + '。' : '写下想穿什么，或直接从衣橱生成一套。'}
                {missing && <Link href="/wardrobe" className="ww-link">去衣橱补充 <ArrowRight size={14}/></Link>}
              </p>
              {mode==='demo' && <Link href="/journal#autumn" className="ww-link">从秋季西装开始 <ArrowRight size={14}/></Link>}
              </div>
            </div>
          )}

          {operation && (
            <div>
              <p role="status">{OPERATION_LABELS[operation]}</p>
              {operation !== 'feedback-save' && <small role="timer">已等待 {elapsedSeconds} 秒</small>}
            </div>
          )}

          {current && (
            <article className="ww-result">
              <div className="ww-detail-heading">
                <h3>当前穿搭</h3>
                <small>{beijingDate(current.createdAt)} · {current.basis.knowledgeVersion?.startsWith('local-') ? '免 Key 推荐' : current.basis.knowledgeVersion ? '云端推荐' : '已保存'}</small>
              </div>
              {applied && <SelectionSummary items={items} conditions={appliedConditions}/>}
              <div className="ww-canvas"><OutfitFlatLay result={current} load={loadImage}/></div>
              <DecisionActions current={current} results={roundView.results} services={services} items={items} disabled={controlsDisabled}>
                <button type="button" className="ww-secondary" disabled={controlsDisabled} onClick={() => void swapOutfit()}>
                  <RefreshCw size={16}/>{operation === 'swap-outfit' ? '正在调整…' : '换一套'}
                </button>
              </DecisionActions>
              <OutfitGarmentList
                result={current}
                load={loadImage}
                fixed={fixedForResult(current.snapshots,appliedConditions)}
                onSwapItem={swapItem}
                disabled={controlsDisabled}
                swappingGarmentId={swappingGarmentId}
              />

              <div className="ww-result-reason"><h3>搭配理由</h3>
              <p>{current.reason}</p>

              <h3>生成依据</h3>

              <p>
                {current.basis.label || '未使用额外条件'}
                {current.basis.weather?.source === 'example' && ' · 示例天气'}
              </p>
              {applied?.preference?.text && <p>{applied.preference.text}</p>}
              </div>

              {garmentStatus?.deleted.length ? (
                <p role="status">
                  当前搭配包含已删除衣物：
                  {garmentStatus.deleted
                    .map(item => item.name)
                    .join('、')}
                </p>
              ) : null}

              {garmentStatus?.paused.length ? (
                <p role="status">
                  当前搭配包含已暂停衣物：
                  {garmentStatus.paused
                    .map(item => item.name)
                    .join('、')}
                </p>
              ) : null}

              <div className="outfit-feedback-actions">
                <span>这套搭配怎么样？</span>

                <button
                  type="button"
                  disabled={controlsDisabled}
                  onClick={() => openFeedback('like')}
                >
                  ♡ 喜欢
                </button>

                <button
                  type="button"
                  disabled={controlsDisabled}
                  onClick={() => openFeedback('dislike')}
                >
                  不喜欢
                </button>
              </div>
            </article>
          )}
        </div>
      </div>

      {feedbackChoice && current && roundView.round && (
        <FeedbackDialog
          key={`${roundView.round.roundId}:${current.id}`}
          result={current}
          roundId={roundView.round.roundId}
          initialDraft={roundView.feedbackDraft}
          initialChoice={feedbackChoice}
          loadImage={loadImage}
          onDraftChange={updateFeedbackDraft}
          onSave={submitFeedback}
          onCancel={cancelFeedback}
        />
      )}

      {feedbackSaved && (
        <FeedbackSavedDialog
          busy={busy}
          error={feedbackSwapError}
          onSwap={() => void swapByFeedback()}
          onReturn={() => {
            if (!operationLock.current) {
              setFeedbackSaved(false);
            }
          }}
        />
      )}
    </>
  );
}
