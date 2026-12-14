import type {
  Business,
  ContentCategory,
  DesignLayoutTemplate,
  DimensionPreset,
  GeneratedPost,
  PostDesignSpec,
  SocialPlatform,
} from '../types';

const ALL_PLATFORMS: SocialPlatform[] = [
  'instagram',
  'facebook',
  'linkedin',
  'x',
  'tiktok',
  'youtube',
];

const VALID_CATEGORIES: ContentCategory[] = [
  'static_post',
  'carousel',
  'short_video',
  'story',
];

const VALID_LAYOUTS: DesignLayoutTemplate[] = [
  'editorial_split',
  'bold_poster',
  'product_spotlight',
  'minimal_frame',
];

const VALID_BG_STYLES: ReadonlyArray<PostDesignSpec['backgroundStyle']> = [
  'solid_primary',
  'solid_dark',
  'light_clean',
  'gradient_brand',
];

type BgStyle = PostDesignSpec['backgroundStyle'];

export interface RawAICalendarItem {
  dayOffset?: number;
  scheduledDate?: string;
  scheduledTime?: string;
  platform?: string;
  contentType?: string;
  subType?: string;
  title?: string;
  topic?: string;
  objective?: string;
  hook?: string;
  primaryCaption?: string;
  shortCaption?: string;
  professionalCaption?: string;
  caption?: string;
  cta?: string;
  hashtags?: string[];
  designHeadline?: string;
  designSubheadline?: string;
  designEyebrow?: string;
  headline?: string;
  pillar?: string;
  layout?: string;
  backgroundStyle?: string;
}

export function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addDaysToIsoDate(startDateIso: string, dayOffset: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startDateIso);
  const base = match
    ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    : new Date();
  const safeOffset = Number.isFinite(dayOffset) ? Math.max(0, Math.floor(dayOffset)) : 0;
  const target = new Date(base.getFullYear(), base.getMonth(), base.getDate() + safeOffset);
  return toIsoDate(target);
}

export function mapAICalendarItemToPostInput(params: {
  item: RawAICalendarItem;
  index: number;
  totalItems: number;
  startDate: string;
  durationDays: number;
  selectedPlatforms: SocialPlatform[];
  objective: string;
  language: string;
  business: Pick<Business, 'name' | 'category' | 'primaryColor' | 'visualStyle'>;
  ownerId: string;
}): Omit<GeneratedPost, 'id'> {
  const {
    item,
    index,
    totalItems,
    startDate,
    durationDays,
    selectedPlatforms,
    objective,
    language,
    business,
    ownerId,
  } = params;

  const plat: SocialPlatform =
    item.platform && ALL_PLATFORMS.includes(item.platform as SocialPlatform)
      ? (item.platform as SocialPlatform)
      : selectedPlatforms[index % Math.max(1, selectedPlatforms.length)] || 'instagram';

  const cat: ContentCategory =
    item.contentType && VALID_CATEGORIES.includes(item.contentType as ContentCategory)
      ? (item.contentType as ContentCategory)
      : 'static_post';

  const dimPreset: DimensionPreset =
    cat === 'story' || cat === 'short_video'
      ? 'ig_story'
      : plat === 'linkedin'
        ? 'linkedin_post'
        : plat === 'facebook'
          ? 'fb_post'
          : 'ig_square';

  const maxOffset = Math.max(0, durationDays - 1);
  let scheduledDate: string;
  if (typeof item.dayOffset === 'number' && Number.isFinite(item.dayOffset)) {
    const clamped = Math.min(maxOffset, Math.max(0, Math.floor(item.dayOffset)));
    scheduledDate = addDaysToIsoDate(startDate, clamped);
  } else if (
    typeof item.scheduledDate === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(item.scheduledDate)
  ) {
    scheduledDate = item.scheduledDate;
  } else {
    const spreadOffset = Math.min(
      maxOffset,
      Math.floor((index * durationDays) / Math.max(1, totalItems)),
    );
    scheduledDate = addDaysToIsoDate(startDate, spreadOffset);
  }

  const primaryCaption = (item.primaryCaption || item.caption || item.hook || '').trim();
  const shortCaption = (item.shortCaption || item.hook || primaryCaption.slice(0, 160)).trim();
  const professionalCaption = (item.professionalCaption || primaryCaption).trim();
  const cta = (item.cta || 'Learn More').trim();

  const layout: DesignLayoutTemplate =
    item.layout && VALID_LAYOUTS.includes(item.layout as DesignLayoutTemplate)
      ? (item.layout as DesignLayoutTemplate)
      : 'bold_poster';

  const normalizedBg =
    item.backgroundStyle === 'clean_light'
      ? 'light_clean'
      : item.backgroundStyle === 'dark_luxury'
        ? 'solid_dark'
        : item.backgroundStyle === 'solid_brand'
          ? 'solid_primary'
          : item.backgroundStyle;

  const backgroundStyle: BgStyle =
    normalizedBg && VALID_BG_STYLES.includes(normalizedBg as BgStyle)
      ? (normalizedBg as BgStyle)
      : 'gradient_brand';

  const textColor = backgroundStyle === 'light_clean' ? '#0F172A' : '#FFFFFF';

  const spec: PostDesignSpec = {
    variationName: 'Calendar Plan Visual',
    layout,
    headline: (item.designHeadline || item.headline || item.title || business.name).trim(),
    subheadline: (item.designSubheadline || item.hook || item.topic || '').trim(),
    eyebrow: (item.designEyebrow || item.pillar || business.category).trim(),
    ctaLabel: cta,
    backgroundStyle,
    accentColor: business.primaryColor || '#6D28D9',
    textColor,
    visualMood: business.visualStyle || 'Editorial',
  };

  const validTime =
    typeof item.scheduledTime === 'string' && /^\d{2}:\d{2}$/.test(item.scheduledTime.trim())
      ? item.scheduledTime.trim()
      : '10:00';

  return {
    title: (item.title || item.designHeadline || item.topic || 'Scheduled Post').trim(),
    contentType: cat,
    subType: (item.subType || 'Scheduled Calendar Item').trim(),
    platform: plat,
    dimensionPreset: dimPreset,
    objective: (item.objective || objective).trim(),
    topic: (item.topic || item.title || '').trim(),
    language,
    hook: (item.hook || '').trim(),
    cta,
    hashtags: Array.isArray(item.hashtags)
      ? item.hashtags.filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
      : [],
    captions: {
      primary: primaryCaption,
      alternative: professionalCaption || primaryCaption,
      short: shortCaption,
      long: primaryCaption,
      professional: professionalCaption,
      promotional: `${primaryCaption}\n\n${cta}`.trim(),
      storytelling: primaryCaption,
    },
    activeCaptionVariant: 'primary',
    designSpec: spec,
    designVariations: [spec],
    selectedVariationIndex: 0,
    status: 'ready_for_review',
    scheduledDate,
    scheduledTime: validTime,
    ownerId,
  };
}
