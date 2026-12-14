import { jsPDF } from 'jspdf';
import type {
  AnalyticsSnapshot,
  DateRangePreset,
  ReportDoc,
  SocialAccount,
  SocialPlatform,
  SocialPost,
} from '../types';
import { DATA_SOURCE_LABELS, PLATFORM_META } from '../types';

export function getDateRangeBounds(
  preset: DateRangePreset,
  customStart?: string,
  customEnd?: string,
): { start: string; end: string; label: string; days: number } {
  const today = new Date();
  const end =
    preset === 'custom' && customEnd ? customEnd : today.toISOString().slice(0, 10);

  if (preset === 'custom' && customStart) {
    const diffMs = Math.max(
      86_400_000,
      new Date(end).getTime() - new Date(customStart).getTime(),
    );
    return {
      start: customStart,
      end,
      label: `${customStart} to ${end}`,
      days: Math.round(diffMs / 86_400_000),
    };
  }

  const daysMap: Record<Exclude<DateRangePreset, 'custom'>, number> = {
    '7d': 7,
    '30d': 30,
    '90d': 90,
    '180d': 180,
  };
  const labelMap: Record<Exclude<DateRangePreset, 'custom'>, string> = {
    '7d': 'Last 7 days',
    '30d': 'Last 30 days',
    '90d': 'Last 90 days',
    '180d': 'Last 6 months',
  };

  const days = preset === 'custom' ? 30 : daysMap[preset];
  const startD = new Date(today);
  startD.setDate(startD.getDate() - days);
  return {
    start: startD.toISOString().slice(0, 10),
    end,
    label: preset === 'custom' ? 'Last 30 days' : labelMap[preset],
    days,
  };
}

export function filterSnapshotsByRange(
  snapshots: AnalyticsSnapshot[],
  start: string,
  end: string,
): AnalyticsSnapshot[] {
  return snapshots.filter((s) => s.date >= start && s.date <= end);
}

export function filterPostsByRange(
  posts: SocialPost[],
  start: string,
  end: string,
): SocialPost[] {
  return posts.filter((p) => {
    const d = p.publishedAt.slice(0, 10);
    return d >= start && d <= end;
  });
}

export interface AggregatedDashboardMetrics {
  totalFollowers: number;
  totalReach: number;
  totalImpressions: number;
  totalEngagement: number;
  avgEngagementRate: number;
  profileVisits: number;
  websiteClicks: number;
  totalPosts: number;
  followerGrowthPct: number;
  bestPlatform: SocialPlatform | null;
  bestPost: SocialPost | null;
  dataSources: string[];
  timeSeries: Array<{
    date: string;
    followers: number;
    reach: number;
    impressions: number;
    engagement: number;
    engagementRate: number;
  }>;
  platformComparison: Array<{
    platform: SocialPlatform;
    name: string;
    followers: number;
    reach: number;
    impressions: number;
    engagement: number;
    engagementRate: number;
    profileVisits: number;
    websiteClicks: number;
    dataSource: string;
    color: string;
  }>;
}

export function computeDashboardMetrics(
  accounts: SocialAccount[],
  snapshots: AnalyticsSnapshot[],
  posts: SocialPost[],
): AggregatedDashboardMetrics {
  const sourceSet = new Set<string>();
  accounts.forEach((a) => sourceSet.add(DATA_SOURCE_LABELS[a.dataSource]));
  snapshots.forEach((s) => sourceSet.add(DATA_SOURCE_LABELS[s.dataSource]));

  // Latest followers per account
  const latestAccountFollowers = new Map<string, number>();
  accounts.forEach((a) => latestAccountFollowers.set(a.id, a.followers));

  const byDate = new Map<
    string,
    {
      followers: number;
      reach: number;
      impressions: number;
      engagement: number;
      erSum: number;
      count: number;
    }
  >();

  const byPlatform = new Map<
    SocialPlatform,
    {
      followers: number;
      reach: number;
      impressions: number;
      engagement: number;
      erSum: number;
      count: number;
      profileVisits: number;
      websiteClicks: number;
      dataSource: string;
    }
  >();

  for (const acc of accounts) {
    byPlatform.set(acc.platform, {
      followers: acc.followers,
      reach: 0,
      impressions: 0,
      engagement: 0,
      erSum: 0,
      count: 0,
      profileVisits: 0,
      websiteClicks: 0,
      dataSource: DATA_SOURCE_LABELS[acc.dataSource],
    });
  }

  let totalReach = 0;
  let totalImpressions = 0;
  let totalEngagement = 0;
  let profileVisits = 0;
  let websiteClicks = 0;
  let erSum = 0;
  let totalFollowerDelta = 0;

  for (const s of snapshots) {
    totalReach += s.reach;
    totalImpressions += s.impressions;
    totalEngagement += s.engagement;
    profileVisits += s.profileVisits || 0;
    websiteClicks += s.websiteClicks || 0;
    erSum += s.engagementRate || 0;
    totalFollowerDelta += s.followerChange || 0;
    latestAccountFollowers.set(s.accountId, s.followers);

    const day = byDate.get(s.date) || {
      followers: 0,
      reach: 0,
      impressions: 0,
      engagement: 0,
      erSum: 0,
      count: 0,
    };
    day.followers += s.followers;
    day.reach += s.reach;
    day.impressions += s.impressions;
    day.engagement += s.engagement;
    day.erSum += s.engagementRate || 0;
    day.count += 1;
    byDate.set(s.date, day);

    const plat = byPlatform.get(s.platform) || {
      followers: s.followers,
      reach: 0,
      impressions: 0,
      engagement: 0,
      erSum: 0,
      count: 0,
      profileVisits: 0,
      websiteClicks: 0,
      dataSource: DATA_SOURCE_LABELS[s.dataSource],
    };
    plat.followers = Math.max(plat.followers, s.followers);
    plat.reach += s.reach;
    plat.impressions += s.impressions;
    plat.engagement += s.engagement;
    plat.erSum += s.engagementRate || 0;
    plat.count += 1;
    plat.profileVisits += s.profileVisits || 0;
    plat.websiteClicks += s.websiteClicks || 0;
    byPlatform.set(s.platform, plat);
  }

  const totalFollowers = Array.from(latestAccountFollowers.values()).reduce((a, b) => a + b, 0);
  const startFollowers = Math.max(1, totalFollowers - totalFollowerDelta);
  const followerGrowthPct =
    totalFollowers > 0 && snapshots.length > 0
      ? Number(((totalFollowerDelta / startFollowers) * 100).toFixed(2))
      : 0;

  const avgEngagementRate =
    snapshots.length > 0 ? Number((erSum / snapshots.length).toFixed(2)) : 0;

  const timeSeries = Array.from(byDate.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, v]) => ({
      date,
      followers: v.followers,
      reach: v.reach,
      impressions: v.impressions,
      engagement: v.engagement,
      engagementRate: v.count > 0 ? Number((v.erSum / v.count).toFixed(2)) : 0,
    }));

  const platformComparison = Array.from(byPlatform.entries()).map(([platform, v]) => ({
    platform,
    name: PLATFORM_META[platform].name,
    followers: v.followers,
    reach: v.reach,
    impressions: v.impressions,
    engagement: v.engagement,
    engagementRate: v.count > 0 ? Number((v.erSum / v.count).toFixed(2)) : 0,
    profileVisits: v.profileVisits,
    websiteClicks: v.websiteClicks,
    dataSource: v.dataSource,
    color: PLATFORM_META[platform].color,
  }));

  const bestPlatform =
    platformComparison.length > 0
      ? [...platformComparison].sort((a, b) => b.engagementRate - a.engagementRate)[0].platform
      : null;

  const bestPost =
    posts.length > 0
      ? [...posts].sort((a, b) => b.engagementRate - a.engagementRate)[0]
      : null;

  return {
    totalFollowers,
    totalReach,
    totalImpressions,
    totalEngagement,
    avgEngagementRate,
    profileVisits,
    websiteClicks,
    totalPosts: posts.length,
    followerGrowthPct,
    bestPlatform,
    bestPost,
    dataSources: Array.from(sourceSet),
    timeSeries,
    platformComparison,
  };
}

export function formatNumber(n: number | undefined | null): string {
  if (n === undefined || n === null || Number.isNaN(n)) return '—';
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (Math.abs(n) >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString();
}

export function exportReportToCSV(report: ReportDoc, businessName: string) {
  const rows: string[][] = [
    ['SocialPulse AI — Executive Social Media Report'],
    ['Business', businessName],
    ['Report Title', report.title],
    ['Report Type', report.reportType],
    ['Date Range', `${report.dateRangeStart} to ${report.dateRangeEnd}`],
    [],
    ['Metric', 'Value'],
    ...Object.entries(report.metricsSnapshot || {}).map(([k, v]) => [k, String(v)]),
    [],
    ['Executive Summary'],
    [report.executiveSummary],
    [],
    ['AI Insights'],
    ...(report.aiInsights || []).map((i, idx) => [`Insight ${idx + 1}`, i]),
    [],
    ['Recommended Next Steps'],
    ...(report.nextSteps || []).map((s, idx) => [`Step ${idx + 1}`, s]),
  ];

  const csvContent = rows
    .map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
    .join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${businessName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${report.reportType}-report.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportReportToPDF(report: ReportDoc, businessName: string) {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const margin = 44;
  const maxWidth = 510;
  let y = 52;

  const ensureSpace = (needed: number) => {
    if (y + needed > 780) {
      doc.addPage();
      y = 52;
    }
  };

  // Header band
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 595, 86, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text('SocialPulse AI — Performance Report', margin, 42);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(203, 213, 225);
  doc.text(
    `${businessName}  |  ${report.reportType.toUpperCase()}  |  ${report.dateRangeStart} to ${report.dateRangeEnd}`,
    margin,
    64,
  );

  y = 114;
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(report.title, margin, y);
  y += 24;

  // Metrics Grid
  doc.setFontSize(11);
  doc.setTextColor(71, 85, 105);
  doc.text('Key Performance Summary', margin, y);
  y += 16;

  const entries = Object.entries(report.metricsSnapshot || {});
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  entries.forEach(([key, val], idx) => {
    const colX = idx % 2 === 0 ? margin : margin + 260;
    if (idx % 2 === 0 && idx > 0) y += 18;
    ensureSpace(20);
    doc.setFont('helvetica', 'bold');
    doc.text(`${key}:`, colX, y);
    doc.setFont('helvetica', 'normal');
    doc.text(String(val), colX + 125, y);
  });
  y += 30;

  // Executive Summary
  ensureSpace(60);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(71, 85, 105);
  doc.text('Executive Summary', margin, y);
  y += 16;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(30, 41, 59);
  const summaryLines = doc.splitTextToSize(report.executiveSummary, maxWidth);
  summaryLines.forEach((line: string) => {
    ensureSpace(16);
    doc.text(line, margin, y);
    y += 14;
  });
  y += 14;

  // AI Insights
  if (report.aiInsights && report.aiInsights.length > 0) {
    ensureSpace(40);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(71, 85, 105);
    doc.text('AI Strategic Insights', margin, y);
    y += 16;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(30, 41, 59);
    report.aiInsights.forEach((insight, i) => {
      const lines = doc.splitTextToSize(`${i + 1}. ${insight}`, maxWidth);
      lines.forEach((line: string) => {
        ensureSpace(16);
        doc.text(line, margin, y);
        y += 14;
      });
      y += 4;
    });
    y += 10;
  }

  // Next Steps
  if (report.nextSteps && report.nextSteps.length > 0) {
    ensureSpace(40);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(71, 85, 105);
    doc.text('Recommended Next Steps', margin, y);
    y += 16;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(30, 41, 59);
    report.nextSteps.forEach((step, i) => {
      const lines = doc.splitTextToSize(`${i + 1}. ${step}`, maxWidth);
      lines.forEach((line: string) => {
        ensureSpace(16);
        doc.text(line, margin, y);
        y += 14;
      });
      y += 4;
    });
  }

  doc.save(
    `${businessName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${report.reportType}-report.pdf`,
  );
}
