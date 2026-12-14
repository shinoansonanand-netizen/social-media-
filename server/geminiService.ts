import { GoogleGenAI, Type } from '@google/genai';

const GEMINI_MODEL = 'gemini-4-hydrogen';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Add a valid Gemini API key in Settings > Secrets.',
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function generateStructuredJson<T>(
  systemInstruction: string,
  prompt: string,
  responseSchema: Record<string, unknown>,
): Promise<T> {
  const ai = getGeminiClient();
  let lastError: unknown;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema,
        },
      });

      const raw = (response.text ?? '').trim();
      if (!raw) {
        throw new Error('Gemini returned an empty response.');
      }
      return JSON.parse(raw) as T;
    } catch (err) {
      lastError = err;
      const errMsg = err instanceof Error ? err.message : String(err);
      if (
        errMsg.includes('API_KEY_INVALID') ||
        errMsg.includes('PERMISSION_DENIED') ||
        errMsg.includes('NOT_FOUND') ||
        errMsg.includes('RESOURCE_EXHAUSTED')
      ) {
        throw err;
      }
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 600));
      }
    }
  }
  throw lastError;
}

const INTEGRITY_RULES = `
CRITICAL DATA INTEGRITY RULES:
- Never fabricate platform metrics, real-time search volumes, or private demographic statistics as if they came from a live API.
- Clearly distinguish between provided account data (whether Connected API, CSV Import, Manual Entry, or Demo Sample) and AI-generated estimates.
- Always label projected improvements or outcomes explicitly as "AI Estimate".
- Provide specific, concrete, actionable marketing guidance tailored strictly to the provided business context and metrics.
`;

export async function generateWeeklySummary(payload: {
  business: Record<string, unknown>;
  dateRangeLabel: string;
  metricsSummary: Record<string, unknown>;
  platformBreakdown: unknown[];
  topPost?: Record<string, unknown> | null;
  dataSources: string[];
}) {
  const systemInstruction = `You are a senior social media analytics director preparing a concise executive performance briefing. ${INTEGRITY_RULES}`;
  const prompt = `Analyze the following social media performance data for ${String(payload.business.name || 'the business')} (${String(payload.business.category || 'General')}) over "${payload.dateRangeLabel}".
Data provenance in this view: ${payload.dataSources.join(', ') || 'None'}.
Aggregated Metrics: ${JSON.stringify(payload.metricsSummary)}
Platform Breakdown: ${JSON.stringify(payload.platformBreakdown)}
Top Post: ${JSON.stringify(payload.topPost || 'No posts in range')}

Return a crisp executive summary, 3 key wins, 2 watch-outs, and 3 immediate next actions.`;

  return generateStructuredJson<{
    headline: string;
    summary: string;
    wins: string[];
    watchouts: string[];
    nextActions: string[];
  }>(systemInstruction, prompt, {
    type: Type.OBJECT,
    properties: {
      headline: { type: Type.STRING },
      summary: { type: Type.STRING },
      wins: { type: Type.ARRAY, items: { type: Type.STRING } },
      watchouts: { type: Type.ARRAY, items: { type: Type.STRING } },
      nextActions: { type: Type.ARRAY, items: { type: Type.STRING } },
    },
    required: ['headline', 'summary', 'wins', 'watchouts', 'nextActions'],
  });
}

export async function generateGrowthAdvisorAudit(payload: {
  business: Record<string, unknown>;
  accounts: unknown[];
  metricsSummary: Record<string, unknown>;
  topPosts: unknown[];
  bottomPosts: unknown[];
  competitors: unknown[];
  audienceSummary: unknown;
  dataSourceContext: string;
}) {
  const systemInstruction = `You are SocialPulse AI's Lead Growth Strategist. Analyze connected social media data, posting cadence, top/bottom posts, audience profile, and competitors to produce a transparent AI Growth Score (0-100, clearly framed as an internal composite index, NOT an official platform metric) and 8-10 high-impact, evidence-backed recommendations covering slow growth diagnosis, low-view posts, content formats, posting frequency, engagement improvement, genuine follower acquisition, lead generation, profile-to-customer conversion, and mistakes to avoid. ${INTEGRITY_RULES}`;

  const prompt = `Business Profile: ${JSON.stringify(payload.business)}
Data Source Context: ${payload.dataSourceContext}
Connected/Imported Accounts: ${JSON.stringify(payload.accounts)}
Aggregated Metrics: ${JSON.stringify(payload.metricsSummary)}
Top Performing Posts: ${JSON.stringify(payload.topPosts)}
Bottom Performing Posts: ${JSON.stringify(payload.bottomPosts)}
Tracked Competitors: ${JSON.stringify(payload.competitors)}
Audience Profile: ${JSON.stringify(payload.audienceSummary)}

Produce:
1. growthScore (0-100 integer) calculated strictly from the 6 transparent scoreFactors (each 0-100): engagement, followerGrowth, contentConsistency, reachTrend, audienceInteraction, contentPerformance.
2. summary: Executive diagnosis referencing concrete numbers from the provided data.
3. recommendations: 8 distinct recommendations with category, problemIdentified, evidenceFromData, recommendedAction, reasonBehindAction, expectedOutcomeEstimate (must begin with "AI Estimate:"), priority ("High" | "Medium" | "Low"), and suggestedTimeline.`;

  return generateStructuredJson<{
    growthScore: number;
    scoreFactors: {
      engagement: number;
      followerGrowth: number;
      contentConsistency: number;
      reachTrend: number;
      audienceInteraction: number;
      contentPerformance: number;
    };
    summary: string;
    recommendations: Array<{
      id: string;
      category: string;
      problemIdentified: string;
      evidenceFromData: string;
      recommendedAction: string;
      reasonBehindAction: string;
      expectedOutcomeEstimate: string;
      priority: 'High' | 'Medium' | 'Low';
      suggestedTimeline: string;
    }>;
  }>(systemInstruction, prompt, {
    type: Type.OBJECT,
    properties: {
      growthScore: { type: Type.INTEGER },
      scoreFactors: {
        type: Type.OBJECT,
        properties: {
          engagement: { type: Type.INTEGER },
          followerGrowth: { type: Type.INTEGER },
          contentConsistency: { type: Type.INTEGER },
          reachTrend: { type: Type.INTEGER },
          audienceInteraction: { type: Type.INTEGER },
          contentPerformance: { type: Type.INTEGER },
        },
        required: [
          'engagement',
          'followerGrowth',
          'contentConsistency',
          'reachTrend',
          'audienceInteraction',
          'contentPerformance',
        ],
      },
      summary: { type: Type.STRING },
      recommendations: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            id: { type: Type.STRING },
            category: { type: Type.STRING },
            problemIdentified: { type: Type.STRING },
            evidenceFromData: { type: Type.STRING },
            recommendedAction: { type: Type.STRING },
            reasonBehindAction: { type: Type.STRING },
            expectedOutcomeEstimate: { type: Type.STRING },
            priority: { type: Type.STRING },
            suggestedTimeline: { type: Type.STRING },
          },
          required: [
            'id',
            'category',
            'problemIdentified',
            'evidenceFromData',
            'recommendedAction',
            'reasonBehindAction',
            'expectedOutcomeEstimate',
            'priority',
            'suggestedTimeline',
          ],
        },
      },
    },
    required: ['growthScore', 'scoreFactors', 'summary', 'recommendations'],
  });
}

export async function generateContentStrategy(payload: {
  businessName: string;
  category: string;
  productsOrServices: string;
  targetAudience: string;
  location: string;
  marketingObjective: string;
  platforms: string[];
  brandTone: string;
  contentFrequency: string;
  horizon: '7d' | '30d';
}) {
  const count = payload.horizon === '7d' ? 7 : 14;
  const systemInstruction = `You are an elite social media creative director and content strategist. Build practical, publish-ready content calendars covering diverse pillars (Educational, Promotional, Brand Awareness, Customer Testimonial, Behind-the-Scenes) and formats (Reel, Carousel, Static Post, Story, Short Video, Thread). Never use generic clichés. ${INTEGRITY_RULES}`;

  const prompt = `Create a ${payload.horizon === '7d' ? '7-day' : '30-day (14 high-priority milestone slots across 4 weeks)'} content strategy for:
- Business: ${payload.businessName} (${payload.category})
- Products/Services: ${payload.productsOrServices}
- Target Audience: ${payload.targetAudience}
- Location: ${payload.location || 'Global / Online'}
- Objective: ${payload.marketingObjective}
- Preferred Platforms: ${payload.platforms.join(', ')}
- Brand Tone: ${payload.brandTone}
- Target Frequency: ${payload.contentFrequency}

Generate strategySummary, pillarMix (list of pillar + percentage), and exactly ${count} concrete content ideas. Each idea must use one of these platform values: instagram, facebook, youtube, linkedin, tiktok, x.`;

  return generateStructuredJson<{
    strategySummary: string;
    pillarMix: { pillar: string; percentage: number; rationale: string }[];
    ideas: Array<{
      title: string;
      objective: string;
      targetAudience: string;
      hook: string;
      caption: string;
      cta: string;
      hashtags: string[];
      platform: 'instagram' | 'facebook' | 'youtube' | 'linkedin' | 'tiktok' | 'x';
      format: string;
      contentPillar: string;
      creativeDirection: string;
      bestTimeToTest: string;
      dayOffset: number;
    }>;
  }>(systemInstruction, prompt, {
    type: Type.OBJECT,
    properties: {
      strategySummary: { type: Type.STRING },
      pillarMix: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            pillar: { type: Type.STRING },
            percentage: { type: Type.INTEGER },
            rationale: { type: Type.STRING },
          },
          required: ['pillar', 'percentage', 'rationale'],
        },
      },
      ideas: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            objective: { type: Type.STRING },
            targetAudience: { type: Type.STRING },
            hook: { type: Type.STRING },
            caption: { type: Type.STRING },
            cta: { type: Type.STRING },
            hashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
            platform: { type: Type.STRING },
            format: { type: Type.STRING },
            contentPillar: { type: Type.STRING },
            creativeDirection: { type: Type.STRING },
            bestTimeToTest: { type: Type.STRING },
            dayOffset: { type: Type.INTEGER },
          },
          required: [
            'title',
            'objective',
            'targetAudience',
            'hook',
            'caption',
            'cta',
            'hashtags',
            'platform',
            'format',
            'contentPillar',
            'creativeDirection',
            'bestTimeToTest',
            'dayOffset',
          ],
        },
      },
    },
    required: ['strategySummary', 'pillarMix', 'ideas'],
  });
}

export async function regenerateSingleContentIdea(payload: {
  businessName: string;
  category: string;
  brandTone: string;
  previousIdea: Record<string, unknown>;
  feedback?: string;
}) {
  const systemInstruction = `You are a creative social media strategist. Generate a fresh, distinct alternative to the previous content idea while matching the same platform and business positioning. ${INTEGRITY_RULES}`;
  const prompt = `Business: ${payload.businessName} (${payload.category}), Tone: ${payload.brandTone}.
Previous idea to replace: ${JSON.stringify(payload.previousIdea)}
Additional direction: ${payload.feedback || 'Create a stronger hook and sharper angle.'}`;

  return generateStructuredJson<{
    title: string;
    objective: string;
    targetAudience: string;
    hook: string;
    caption: string;
    cta: string;
    hashtags: string[];
    platform: 'instagram' | 'facebook' | 'youtube' | 'linkedin' | 'tiktok' | 'x';
    format: string;
    contentPillar: string;
    creativeDirection: string;
    bestTimeToTest: string;
  }>(systemInstruction, prompt, {
    type: Type.OBJECT,
    properties: {
      title: { type: Type.STRING },
      objective: { type: Type.STRING },
      targetAudience: { type: Type.STRING },
      hook: { type: Type.STRING },
      caption: { type: Type.STRING },
      cta: { type: Type.STRING },
      hashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
      platform: { type: Type.STRING },
      format: { type: Type.STRING },
      contentPillar: { type: Type.STRING },
      creativeDirection: { type: Type.STRING },
      bestTimeToTest: { type: Type.STRING },
    },
    required: [
      'title',
      'objective',
      'targetAudience',
      'hook',
      'caption',
      'cta',
      'hashtags',
      'platform',
      'format',
      'contentPillar',
      'creativeDirection',
      'bestTimeToTest',
    ],
  });
}

export async function analyzeSinglePost(payload: {
  business: Record<string, unknown>;
  post: Record<string, unknown>;
  accountBenchmark: Record<string, unknown>;
}) {
  const systemInstruction = `You are a social media content performance analyst. Diagnose why an individual post over- or under-performed relative to account benchmarks. Evaluate the hook, caption, creative format, and CTA honestly. ${INTEGRITY_RULES}`;
  const prompt = `Business: ${JSON.stringify(payload.business)}
Account Benchmark: ${JSON.stringify(payload.accountBenchmark)}
Post to Analyze: ${JSON.stringify(payload.post)}

Provide verdict, hookAssessment, captionAssessment, formatAssessment, ctaAssessment, and 4 concrete improvements for future posts.`;

  return generateStructuredJson<{
    verdict: string;
    hookAssessment: string;
    captionAssessment: string;
    formatAssessment: string;
    ctaAssessment: string;
    improvements: string[];
  }>(systemInstruction, prompt, {
    type: Type.OBJECT,
    properties: {
      verdict: { type: Type.STRING },
      hookAssessment: { type: Type.STRING },
      captionAssessment: { type: Type.STRING },
      formatAssessment: { type: Type.STRING },
      ctaAssessment: { type: Type.STRING },
      improvements: { type: Type.ARRAY, items: { type: Type.STRING } },
    },
    required: [
      'verdict',
      'hookAssessment',
      'captionAssessment',
      'formatAssessment',
      'ctaAssessment',
      'improvements',
    ],
  });
}

export async function analyzeCompetitor(payload: {
  business: Record<string, unknown>;
  ownSummary: Record<string, unknown>;
  competitor: Record<string, unknown>;
}) {
  const systemInstruction = `You are a competitive intelligence strategist for social media brands. Compare our business against a tracked competitor using strictly the provided public/user-entered observations. Explicitly acknowledge unavailable private competitor metrics (such as private reach, saves, or ad spend) in unavailableDataCaveat rather than inventing them. ${INTEGRITY_RULES}`;
  const prompt = `Our Business: ${JSON.stringify(payload.business)}
Our Metrics Summary: ${JSON.stringify(payload.ownSummary)}
Competitor Profile: ${JSON.stringify(payload.competitor)}

Answer: What is the competitor doing better, what strategies appear to work for them, what opportunities are they missing, how can we differentiate, and what unique content angles should we pursue?`;

  return generateStructuredJson<{
    doingBetter: string[];
    workingStrategies: string[];
    missedOpportunities: string[];
    differentiationPlan: string[];
    uniqueAngles: string[];
    unavailableDataCaveat: string;
  }>(systemInstruction, prompt, {
    type: Type.OBJECT,
    properties: {
      doingBetter: { type: Type.ARRAY, items: { type: Type.STRING } },
      workingStrategies: { type: Type.ARRAY, items: { type: Type.STRING } },
      missedOpportunities: { type: Type.ARRAY, items: { type: Type.STRING } },
      differentiationPlan: { type: Type.ARRAY, items: { type: Type.STRING } },
      uniqueAngles: { type: Type.ARRAY, items: { type: Type.STRING } },
      unavailableDataCaveat: { type: Type.STRING },
    },
    required: [
      'doingBetter',
      'workingStrategies',
      'missedOpportunities',
      'differentiationPlan',
      'uniqueAngles',
      'unavailableDataCaveat',
    ],
  });
}

export async function analyzeAudienceGap(payload: {
  business: Record<string, unknown>;
  icp: Record<string, unknown>;
  platformAudience: unknown;
}) {
  const systemInstruction = `You are an audience intelligence analyst. Compare a business's manually defined Ideal Customer Profile (ICP) against available platform audience demographics. Never invent or infer private demographic attributes that are not provided; explicitly state missing data in dataLimitations. ${INTEGRITY_RULES}`;
  const prompt = `Business: ${JSON.stringify(payload.business)}
Ideal Customer Profile (Manual Input): ${JSON.stringify(payload.icp)}
Available Platform Audience Data: ${JSON.stringify(payload.platformAudience)}

Return alignmentScoreEstimate (0-100 AI estimate), summary, alignedSegments, gapsIdentified, recommendations, and dataLimitations.`;

  return generateStructuredJson<{
    alignmentScoreEstimate: number;
    summary: string;
    alignedSegments: string[];
    gapsIdentified: string[];
    recommendations: string[];
    dataLimitations: string;
  }>(systemInstruction, prompt, {
    type: Type.OBJECT,
    properties: {
      alignmentScoreEstimate: { type: Type.INTEGER },
      summary: { type: Type.STRING },
      alignedSegments: { type: Type.ARRAY, items: { type: Type.STRING } },
      gapsIdentified: { type: Type.ARRAY, items: { type: Type.STRING } },
      recommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
      dataLimitations: { type: Type.STRING },
    },
    required: [
      'alignmentScoreEstimate',
      'summary',
      'alignedSegments',
      'gapsIdentified',
      'recommendations',
      'dataLimitations',
    ],
  });
}

export async function researchHashtagsAndKeywords(payload: {
  niche: string;
  topic: string;
  product: string;
  targetKeyword: string;
  location?: string;
  platform?: string;
}) {
  const systemInstruction = `You are a social SEO and hashtag strategist. Suggest relevant hashtags, niche-specific hashtags, location-based hashtags, industry keywords, content keywords, and search-friendly phrases categorized by relevance and intent.
CRITICAL: NEVER invent real-time hashtag post counts, search volume figures, or trending rank percentages. Clearly note in sourceDisclaimer that these are AI-generated strategic suggestions, separate from verified external search metrics.`;

  const prompt = `Generate hashtag and keyword research for:
- Business Niche: ${payload.niche}
- Content Topic: ${payload.topic}
- Product/Service: ${payload.product}
- Target Keyword: ${payload.targetKeyword}
- Location: ${payload.location || 'Not specified'}
- Primary Platform: ${payload.platform || 'Multi-platform'}`;

  return generateStructuredJson<{
    sourceDisclaimer: string;
    relevantHashtags: { tag: string; intent: string; relevance: 'High' | 'Medium' }[];
    nicheHashtags: { tag: string; intent: string; relevance: 'High' | 'Medium' }[];
    locationHashtags: { tag: string; intent: string; relevance: 'High' | 'Medium' }[];
    industryKeywords: { keyword: string; intent: string }[];
    contentKeywords: { keyword: string; intent: string }[];
    searchFriendlyPhrases: { phrase: string; suggestedUse: string }[];
  }>(systemInstruction, prompt, {
    type: Type.OBJECT,
    properties: {
      sourceDisclaimer: { type: Type.STRING },
      relevantHashtags: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            tag: { type: Type.STRING },
            intent: { type: Type.STRING },
            relevance: { type: Type.STRING },
          },
          required: ['tag', 'intent', 'relevance'],
        },
      },
      nicheHashtags: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            tag: { type: Type.STRING },
            intent: { type: Type.STRING },
            relevance: { type: Type.STRING },
          },
          required: ['tag', 'intent', 'relevance'],
        },
      },
      locationHashtags: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            tag: { type: Type.STRING },
            intent: { type: Type.STRING },
            relevance: { type: Type.STRING },
          },
          required: ['tag', 'intent', 'relevance'],
        },
      },
      industryKeywords: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            keyword: { type: Type.STRING },
            intent: { type: Type.STRING },
          },
          required: ['keyword', 'intent'],
        },
      },
      contentKeywords: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            keyword: { type: Type.STRING },
            intent: { type: Type.STRING },
          },
          required: ['keyword', 'intent'],
        },
      },
      searchFriendlyPhrases: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            phrase: { type: Type.STRING },
            suggestedUse: { type: Type.STRING },
          },
          required: ['phrase', 'suggestedUse'],
        },
      },
    },
    required: [
      'sourceDisclaimer',
      'relevantHashtags',
      'nicheHashtags',
      'locationHashtags',
      'industryKeywords',
      'contentKeywords',
      'searchFriendlyPhrases',
    ],
  });
}

export async function optimizeCampaign(payload: {
  business: Record<string, unknown>;
  campaign: Record<string, unknown>;
}) {
  const systemInstruction = `You are a performance marketing strategist optimizing social media campaigns. Base every insight strictly on tracked campaign metrics and clearly mark missing conversion/click metrics if zero or untracked. Label all projected lifts as AI Estimates. ${INTEGRITY_RULES}`;
  const prompt = `Business: ${JSON.stringify(payload.business)}
Campaign Data: ${JSON.stringify(payload.campaign)}

Provide summary, strengths, bottlenecks, and 4 prioritized optimizations (action, estimatedImpact labeled as AI Estimate, priority).`;

  return generateStructuredJson<{
    summary: string;
    strengths: string[];
    bottlenecks: string[];
    optimizations: { action: string; estimatedImpact: string; priority: 'High' | 'Medium' | 'Low' }[];
  }>(systemInstruction, prompt, {
    type: Type.OBJECT,
    properties: {
      summary: { type: Type.STRING },
      strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
      bottlenecks: { type: Type.ARRAY, items: { type: Type.STRING } },
      optimizations: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            action: { type: Type.STRING },
            estimatedImpact: { type: Type.STRING },
            priority: { type: Type.STRING },
          },
          required: ['action', 'estimatedImpact', 'priority'],
        },
      },
    },
    required: ['summary', 'strengths', 'bottlenecks', 'optimizations'],
  });
}

export async function generateReportNarrative(payload: {
  business: Record<string, unknown>;
  reportType: string;
  dateRangeStart: string;
  dateRangeEnd: string;
  metricsSnapshot: Record<string, unknown>;
  topPosts: unknown[];
  bottomPosts: unknown[];
  competitors: unknown[];
  campaigns: unknown[];
}) {
  const systemInstruction = `You are a digital marketing agency account director writing a client-ready executive report narrative. Be clear, objective, data-grounded, and transparent about data sources. ${INTEGRITY_RULES}`;
  const prompt = `Generate an executive report for ${String(payload.business.name || 'the client')} (${payload.reportType} report, ${payload.dateRangeStart} to ${payload.dateRangeEnd}).
Metrics Snapshot: ${JSON.stringify(payload.metricsSnapshot)}
Top Posts: ${JSON.stringify(payload.topPosts)}
Bottom Posts: ${JSON.stringify(payload.bottomPosts)}
Competitors: ${JSON.stringify(payload.competitors)}
Campaigns: ${JSON.stringify(payload.campaigns)}

Return executiveSummary (2 concise paragraphs), aiInsights (5 bullet points grounded in data), and nextSteps (5 concrete action items for the next cycle).`;

  return generateStructuredJson<{
    executiveSummary: string;
    aiInsights: string[];
    nextSteps: string[];
  }>(systemInstruction, prompt, {
    type: Type.OBJECT,
    properties: {
      executiveSummary: { type: Type.STRING },
      aiInsights: { type: Type.ARRAY, items: { type: Type.STRING } },
      nextSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
    },
    required: ['executiveSummary', 'aiInsights', 'nextSteps'],
  });
}

export async function runSocialChat(payload: {
  business: Record<string, unknown>;
  contextSnapshot: Record<string, unknown>;
  history: { role: 'user' | 'assistant'; content: string }[];
  message: string;
}): Promise<{ reply: string; dataContextSummary: string }> {
  const ai = getGeminiClient();
  const dataContextSummary = `${String(payload.business.name || 'Workspace')} · ${String(
    payload.contextSnapshot.accountCount ?? 0,
  )} accounts · ${String(payload.contextSnapshot.postCount ?? 0)} posts · Source: ${String(
    payload.contextSnapshot.dataSourcesSummary || 'No data yet',
  )}`;

  const systemInstruction = `You are SocialPulse AI, an expert social media marketing strategist and data analyst advising "${String(
    payload.business.name || 'this business',
  )}" (${String(payload.business.category || 'Business')}).
You MUST ground your answers in the live workspace context below. If the workspace has no connected accounts or is running in Demo Mode, explicitly say so rather than pretending demo data is live data.
${INTEGRITY_RULES}

WORKSPACE CONTEXT:
Business: ${JSON.stringify(payload.business)}
Analytics & Content Summary: ${JSON.stringify(payload.contextSnapshot)}

Write clear, structured, practical responses using short paragraphs and numbered action steps.`;

  const historyLines = payload.history
    .slice(-10)
    .map((m) => `${m.role === 'user' ? 'User' : 'SocialPulse AI'}: ${m.content}`)
    .join('\n\n');

  const fullPrompt = historyLines
    ? `Conversation so far:\n${historyLines}\n\nUser: ${payload.message}`
    : payload.message;

  const response = await ai.models.generateContent({
    model: GEMINI_MODEL,
    contents: fullPrompt,
    config: {
      systemInstruction,
    },
  });

  const reply = (response.text ?? '').trim();
  if (!reply) {
    throw new Error('Gemini returned an empty chat reply.');
  }
  return { reply, dataContextSummary };
}

// ============================================================================
// AGENCY UPGRADE: BRAND LEARNING, CONTENT FACTORY, VIDEO STUDIO, CALENDAR,
// MARKETING MANAGER & GEMINI TTS VOICE-OVER
// ============================================================================

let cachedTtsClient: GoogleGenAI | null = null;
function getTtsClient(): GoogleGenAI {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Add a valid Gemini API key in Settings > Secrets.',
    );
  }
  if (!cachedTtsClient) {
    cachedTtsClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedTtsClient;
}

export async function generateBrandKnowledgeProfile(payload: {
  business: Record<string, unknown>;
  assets: Array<{ name: string; assetType: string; notes?: string }>;
  existingPostsSummary: unknown[];
  analyticsSummary: Record<string, unknown>;
}) {
  const systemInstruction = `You are a Chief Brand Strategist and Creative Director at a top digital marketing agency.
Analyze this client's business details, products/services, USPs, brand colors, typography, visual style, uploaded brand assets, competitors, and any existing social media performance data to create a persistent Brand Knowledge Profile.
All future posts, designs, videos, captions, and campaigns for this client will be grounded in this profile.
${INTEGRITY_RULES}`;

  const prompt = `Client Business Information & Brand Identity:
${JSON.stringify(payload.business)}

Uploaded Brand Assets (${payload.assets.length}):
${JSON.stringify(payload.assets)}

Existing Social Content Summary:
${JSON.stringify(payload.existingPostsSummary)}

Existing Analytics Summary:
${JSON.stringify(payload.analyticsSummary)}

Build a comprehensive, actionable Brand Knowledge Profile tailored exclusively to this client.`;

  return generateStructuredJson<{
    brandSummary: string;
    brandPersonality: string[];
    positioningStatement: string;
    audiencePersona: string;
    coreOfferings: string[];
    messagingPillars: string[];
    visualDirectionRules: string;
    contentThemes: string[];
    competitiveDifferentiators: string[];
    dosAndDonts: { dos: string[]; donts: string[] };
  }>(systemInstruction, prompt, {
    type: Type.OBJECT,
    properties: {
      brandSummary: { type: Type.STRING },
      brandPersonality: { type: Type.ARRAY, items: { type: Type.STRING } },
      positioningStatement: { type: Type.STRING },
      audiencePersona: { type: Type.STRING },
      coreOfferings: { type: Type.ARRAY, items: { type: Type.STRING } },
      messagingPillars: { type: Type.ARRAY, items: { type: Type.STRING } },
      visualDirectionRules: { type: Type.STRING },
      contentThemes: { type: Type.ARRAY, items: { type: Type.STRING } },
      competitiveDifferentiators: { type: Type.ARRAY, items: { type: Type.STRING } },
      dosAndDonts: {
        type: Type.OBJECT,
        properties: {
          dos: { type: Type.ARRAY, items: { type: Type.STRING } },
          donts: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['dos', 'donts'],
      },
    },
    required: [
      'brandSummary',
      'brandPersonality',
      'positioningStatement',
      'audiencePersona',
      'coreOfferings',
      'messagingPillars',
      'visualDirectionRules',
      'contentThemes',
      'competitiveDifferentiators',
      'dosAndDonts',
    ],
  });
}

export async function generateContentFactoryItem(payload: {
  business: Record<string, unknown>;
  brandProfile?: Record<string, unknown> | null;
  contentType: 'static_post' | 'carousel' | 'short_video' | 'story';
  subType: string;
  platform: string;
  dimensionPreset: string;
  objective: string;
  topic: string;
  language: string;
  specialOfferOrNotes?: string;
  availableAssets?: Array<{ id: string; name: string; assetType: string }>;
}) {
  const systemInstruction = `You are an elite social media creative director, graphic designer, and direct-response copywriter acting as an automated AI social media agency employee.
Create a complete, ready-to-produce social media content package grounded strictly in the client's Brand Knowledge Profile, brand colors, tone, and visual identity.
Write ALL captions, hooks, headlines, and CTAs in ${payload.language}.
Provide:
1. 3 distinct visual graphic design variations (using layouts from: "editorial_split", "bold_poster", "product_spotlight", "minimal_frame"; backgroundStyle from: "solid_primary", "solid_dark", "light_clean", "gradient_brand") with crisp short display headlines (max 7 words) suitable for real graphic design rendering.
2. Complete 7-style caption suite (primary, alternative, short, long, professional, promotional, storytelling) plus platform-adapted variants tailored to Instagram, LinkedIn, Facebook, and X (never identical copy-paste across Instagram and LinkedIn!).
3. If contentType is "carousel", generate 5 cohesive slides (slideNumber, headline, body, visualCue, cta).
4. If contentType is "story", generate an interactive sticker concept (interactiveType: poll|question|quiz|countdown|cta_sticker, prompt, options).
${INTEGRITY_RULES}`;

  const prompt = `Client Business: ${JSON.stringify(payload.business)}
Brand Knowledge Profile: ${JSON.stringify(payload.brandProfile || 'Not yet analyzed — infer carefully from business details')}
Available Client Assets: ${JSON.stringify(payload.availableAssets || [])}

Content Brief:
- Content Category: ${payload.contentType}
- Specific Format/Sub-type: ${payload.subType}
- Primary Platform: ${payload.platform}
- Dimension Preset: ${payload.dimensionPreset}
- Campaign Objective: ${payload.objective}
- Content Topic: ${payload.topic}
- Language: ${payload.language}
- Special Notes / Offer: ${payload.specialOfferOrNotes || 'None'}`;

  const designSpecSchema = {
    type: Type.OBJECT,
    properties: {
      variationName: { type: Type.STRING },
      layout: { type: Type.STRING },
      headline: { type: Type.STRING },
      subheadline: { type: Type.STRING },
      eyebrow: { type: Type.STRING },
      ctaLabel: { type: Type.STRING },
      backgroundStyle: { type: Type.STRING },
      accentColor: { type: Type.STRING },
      textColor: { type: Type.STRING },
      visualMood: { type: Type.STRING },
    },
    required: [
      'variationName',
      'layout',
      'headline',
      'subheadline',
      'eyebrow',
      'ctaLabel',
      'backgroundStyle',
      'accentColor',
      'textColor',
      'visualMood',
    ],
  };

  return generateStructuredJson<{
    title: string;
    hook: string;
    cta: string;
    hashtags: string[];
    captions: {
      primary: string;
      alternative: string;
      short: string;
      long: string;
      professional: string;
      promotional: string;
      storytelling: string;
      platformAdapted: {
        instagram: string;
        linkedin: string;
        facebook: string;
        x: string;
      };
    };
    designVariations: Array<{
      variationName: string;
      layout: 'editorial_split' | 'bold_poster' | 'product_spotlight' | 'minimal_frame';
      headline: string;
      subheadline: string;
      eyebrow: string;
      ctaLabel: string;
      backgroundStyle: 'solid_primary' | 'solid_dark' | 'light_clean' | 'gradient_brand';
      accentColor: string;
      textColor: string;
      visualMood: string;
    }>;
    carouselSlides: Array<{
      slideNumber: number;
      headline: string;
      body: string;
      visualCue: string;
      cta: string;
    }>;
    storyInteractive: {
      interactiveType: 'poll' | 'question' | 'quiz' | 'countdown' | 'cta_sticker';
      prompt: string;
      options: string[];
    };
  }>(systemInstruction, prompt, {
    type: Type.OBJECT,
    properties: {
      title: { type: Type.STRING },
      hook: { type: Type.STRING },
      cta: { type: Type.STRING },
      hashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
      captions: {
        type: Type.OBJECT,
        properties: {
          primary: { type: Type.STRING },
          alternative: { type: Type.STRING },
          short: { type: Type.STRING },
          long: { type: Type.STRING },
          professional: { type: Type.STRING },
          promotional: { type: Type.STRING },
          storytelling: { type: Type.STRING },
          platformAdapted: {
            type: Type.OBJECT,
            properties: {
              instagram: { type: Type.STRING },
              linkedin: { type: Type.STRING },
              facebook: { type: Type.STRING },
              x: { type: Type.STRING },
            },
            required: ['instagram', 'linkedin', 'facebook', 'x'],
          },
        },
        required: [
          'primary',
          'alternative',
          'short',
          'long',
          'professional',
          'promotional',
          'storytelling',
          'platformAdapted',
        ],
      },
      designVariations: {
        type: Type.ARRAY,
        items: designSpecSchema,
      },
      carouselSlides: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            slideNumber: { type: Type.INTEGER },
            headline: { type: Type.STRING },
            body: { type: Type.STRING },
            visualCue: { type: Type.STRING },
            cta: { type: Type.STRING },
          },
          required: ['slideNumber', 'headline', 'body', 'visualCue', 'cta'],
        },
      },
      storyInteractive: {
        type: Type.OBJECT,
        properties: {
          interactiveType: { type: Type.STRING },
          prompt: { type: Type.STRING },
          options: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['interactiveType', 'prompt', 'options'],
      },
    },
    required: [
      'title',
      'hook',
      'cta',
      'hashtags',
      'captions',
      'designVariations',
      'carouselSlides',
      'storyInteractive',
    ],
  });
}

export async function regenerateMultiCaptions(payload: {
  business: Record<string, unknown>;
  brandProfile?: Record<string, unknown> | null;
  topic: string;
  platform: string;
  objective: string;
  language: string;
  feedback?: string;
}) {
  const systemInstruction = `You are a multilingual social media copywriter. Generate 7 distinct caption styles (primary, alternative, short, long, professional, promotional, storytelling) plus tailored platform-specific versions for Instagram, LinkedIn, Facebook, and X in ${payload.language}. Every caption must feature an opening hook, brand-specific value, suitable emojis, hashtags, and a strong CTA.`;

  const prompt = `Business: ${JSON.stringify(payload.business)}
Brand Profile: ${JSON.stringify(payload.brandProfile || {})}
Topic: ${payload.topic}
Primary Platform: ${payload.platform}
Objective: ${payload.objective}
Language: ${payload.language}
Revision Feedback: ${payload.feedback || 'Produce a fresh, engaging angle'}`;

  return generateStructuredJson<{
    hashtags: string[];
    captions: {
      primary: string;
      alternative: string;
      short: string;
      long: string;
      professional: string;
      promotional: string;
      storytelling: string;
      platformAdapted: {
        instagram: string;
        linkedin: string;
        facebook: string;
        x: string;
      };
    };
  }>(systemInstruction, prompt, {
    type: Type.OBJECT,
    properties: {
      hashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
      captions: {
        type: Type.OBJECT,
        properties: {
          primary: { type: Type.STRING },
          alternative: { type: Type.STRING },
          short: { type: Type.STRING },
          long: { type: Type.STRING },
          professional: { type: Type.STRING },
          promotional: { type: Type.STRING },
          storytelling: { type: Type.STRING },
          platformAdapted: {
            type: Type.OBJECT,
            properties: {
              instagram: { type: Type.STRING },
              linkedin: { type: Type.STRING },
              facebook: { type: Type.STRING },
              x: { type: Type.STRING },
            },
            required: ['instagram', 'linkedin', 'facebook', 'x'],
          },
        },
        required: [
          'primary',
          'alternative',
          'short',
          'long',
          'professional',
          'promotional',
          'storytelling',
          'platformAdapted',
        ],
      },
    },
    required: ['hashtags', 'captions'],
  });
}

export async function generateVideoProductionPlan(payload: {
  business: Record<string, unknown>;
  brandProfile?: Record<string, unknown> | null;
  platform: string;
  videoType: string;
  topic: string;
  objective: string;
  durationSeconds: number;
  language: string;
  style: string;
}) {
  const sceneCount = payload.durationSeconds <= 15 ? 4 : payload.durationSeconds <= 30 ? 5 : 6;
  const systemInstruction = `You are a short-form video director and scriptwriter for social media brands.
Build a production-ready video plan in ${payload.language} grounded in the client's Brand Knowledge Profile.
Divide the video into exactly ${sceneCount} tightly paced scenes whose durations sum to approximately ${payload.durationSeconds} seconds.
Each scene must have: sceneNumber, durationSeconds, headline (short punchy on-screen title max 6 words), subtitleText (concise caption line), narrationLine (spoken voice-over line), visualDirection, motionCue ("zoom_in" | "pan_left" | "pan_right" | "fade_rise"), and accentHex (brand-aligned hex color).
Also provide a full 7-style caption pack and hashtags.`;

  const prompt = `Client Business: ${JSON.stringify(payload.business)}
Brand Profile: ${JSON.stringify(payload.brandProfile || {})}
Video Brief:
- Platform: ${payload.platform}
- Video Type: ${payload.videoType}
- Topic: ${payload.topic}
- Objective: ${payload.objective}
- Target Duration: ${payload.durationSeconds} seconds
- Language: ${payload.language}
- Visual & Editing Style: ${payload.style}`;

  return generateStructuredJson<{
    title: string;
    concept: string;
    openingHook: string;
    fullScript: string;
    endingCta: string;
    hashtags: string[];
    scenes: Array<{
      sceneNumber: number;
      durationSeconds: number;
      headline: string;
      subtitleText: string;
      narrationLine: string;
      visualDirection: string;
      motionCue: 'zoom_in' | 'pan_left' | 'pan_right' | 'fade_rise';
      accentHex: string;
    }>;
    captions: {
      primary: string;
      alternative: string;
      short: string;
      long: string;
      professional: string;
      promotional: string;
      storytelling: string;
    };
  }>(systemInstruction, prompt, {
    type: Type.OBJECT,
    properties: {
      title: { type: Type.STRING },
      concept: { type: Type.STRING },
      openingHook: { type: Type.STRING },
      fullScript: { type: Type.STRING },
      endingCta: { type: Type.STRING },
      hashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
      scenes: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            sceneNumber: { type: Type.INTEGER },
            durationSeconds: { type: Type.NUMBER },
            headline: { type: Type.STRING },
            subtitleText: { type: Type.STRING },
            narrationLine: { type: Type.STRING },
            visualDirection: { type: Type.STRING },
            motionCue: { type: Type.STRING },
            accentHex: { type: Type.STRING },
          },
          required: [
            'sceneNumber',
            'durationSeconds',
            'headline',
            'subtitleText',
            'narrationLine',
            'visualDirection',
            'motionCue',
            'accentHex',
          ],
        },
      },
      captions: {
        type: Type.OBJECT,
        properties: {
          primary: { type: Type.STRING },
          alternative: { type: Type.STRING },
          short: { type: Type.STRING },
          long: { type: Type.STRING },
          professional: { type: Type.STRING },
          promotional: { type: Type.STRING },
          storytelling: { type: Type.STRING },
        },
        required: [
          'primary',
          'alternative',
          'short',
          'long',
          'professional',
          'promotional',
          'storytelling',
        ],
      },
    },
    required: [
      'title',
      'concept',
      'openingHook',
      'fullScript',
      'endingCta',
      'hashtags',
      'scenes',
      'captions',
    ],
  });
}

export async function generateVoiceOverWav(payload: {
  narrationText: string;
  voiceName?: string;
  stylePrompt?: string;
}): Promise<{ audioBase64: string; mimeType: string }> {
  const ttsAi = getTtsClient();
  const voice = payload.voiceName || 'Kore';
  const response = await ttsAi.models.generateContent({
    model: 'gemini-3.8-flash-lite-tts',
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: payload.narrationText.slice(0, 1500),
            speechMetadata: {
              style: payload.stylePrompt || 'Confident, engaging brand narrator',
            },
          },
        ],
      },
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: voice },
        },
      },
    },
  });

  const audioPart = response.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!audioPart?.inlineData?.data) {
    throw new Error('TTS model did not return audio data.');
  }
  return {
    audioBase64: audioPart.inlineData.data,
    mimeType: audioPart.inlineData.mimeType || 'audio/wav',
  };
}

export async function generateIntelligentCalendar(payload: {
  business: Record<string, unknown>;
  brandProfile?: Record<string, unknown> | null;
  durationDays: number;
  startDate: string;
  platforms: string[];
  objective: string;
  language: string;
}) {
  const itemCount = payload.durationDays <= 7 ? 7 : payload.durationDays <= 15 ? 10 : 14;
  const systemInstruction = `You are a Senior Social Media Account Director building an automated content calendar for a digital marketing agency client.
Create ${itemCount} scheduled social media posts spread evenly across ${payload.durationDays} days starting from ${payload.startDate}, mixing Static Posts, Carousels, Short-Form Videos (Reels/Shorts), and Interactive Stories across the selected platforms (${payload.platforms.join(', ')}).
Write all copy in ${payload.language}. Ground every item in the client's Brand Knowledge Profile, business category, and marketing objectives.
Return contentType strictly from ["static_post", "carousel", "short_video", "story"], platform strictly from ${JSON.stringify(payload.platforms)}, layout from ["editorial_split", "bold_poster", "product_spotlight", "minimal_frame"], backgroundStyle from ["solid_primary", "solid_dark", "light_clean", "gradient_brand"].`;

  const prompt = `Client Business: ${JSON.stringify(payload.business)}
Brand Knowledge Profile: ${JSON.stringify(payload.brandProfile || {})}
Campaign Duration: ${payload.durationDays} days starting ${payload.startDate}
Target Objective: ${payload.objective}
Selected Platforms: ${payload.platforms.join(', ')}
Language: ${payload.language}`;

  return generateStructuredJson<{
    calendarSummary: string;
    items: Array<{
      dayOffset: number;
      scheduledTime: string;
      platform: string;
      contentType: 'static_post' | 'carousel' | 'short_video' | 'story';
      subType: string;
      title: string;
      topic: string;
      objective: string;
      hook: string;
      primaryCaption: string;
      shortCaption: string;
      professionalCaption: string;
      cta: string;
      hashtags: string[];
      designHeadline: string;
      designSubheadline: string;
      designEyebrow: string;
      layout: 'editorial_split' | 'bold_poster' | 'product_spotlight' | 'minimal_frame';
      backgroundStyle: 'solid_primary' | 'solid_dark' | 'light_clean' | 'gradient_brand';
    }>;
  }>(systemInstruction, prompt, {
    type: Type.OBJECT,
    properties: {
      calendarSummary: { type: Type.STRING },
      items: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            dayOffset: { type: Type.INTEGER },
            scheduledTime: { type: Type.STRING },
            platform: { type: Type.STRING },
            contentType: { type: Type.STRING },
            subType: { type: Type.STRING },
            title: { type: Type.STRING },
            topic: { type: Type.STRING },
            objective: { type: Type.STRING },
            hook: { type: Type.STRING },
            primaryCaption: { type: Type.STRING },
            shortCaption: { type: Type.STRING },
            professionalCaption: { type: Type.STRING },
            cta: { type: Type.STRING },
            hashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
            designHeadline: { type: Type.STRING },
            designSubheadline: { type: Type.STRING },
            designEyebrow: { type: Type.STRING },
            layout: { type: Type.STRING },
            backgroundStyle: { type: Type.STRING },
          },
          required: [
            'dayOffset',
            'scheduledTime',
            'platform',
            'contentType',
            'subType',
            'title',
            'topic',
            'objective',
            'hook',
            'primaryCaption',
            'shortCaption',
            'professionalCaption',
            'cta',
            'hashtags',
            'designHeadline',
            'designSubheadline',
            'designEyebrow',
            'layout',
            'backgroundStyle',
          ],
        },
      },
    },
    required: ['calendarSummary', 'items'],
  });
}

export async function generateMarketingManagerPlan(payload: {
  business: Record<string, unknown>;
  brandProfile?: Record<string, unknown> | null;
  accounts: unknown[];
  metricsSummary: Record<string, unknown>;
  publishedPosts: unknown[];
  generatedPostsCount: number;
  competitors: unknown[];
  dataSourceContext: string;
}) {
  const systemInstruction = `You are an autonomous AI Marketing Manager for a digital marketing agency managing a specific client account.
Deliver:
1. Weekly and Monthly marketing strategies.
2. Content gaps and concrete "next posts to publish".
3. Campaign ideas, promotional opportunities, audience growth tactics, engagement improvements, lead generation ideas, and competitor differentiation.
4. A data-grounded Performance Learning Feedback Loop that strictly analyzes ONLY the provided historical publishedPosts metrics (e.g., comparing educational Reels vs promotional static posts). If no real published post history exists yet, clearly state that in dataSourceBasis and explain what baseline experiments to run first — NEVER invent fake historical metrics.
${INTEGRITY_RULES}`;

  const prompt = `Client Business: ${JSON.stringify(payload.business)}
Brand Knowledge Profile: ${JSON.stringify(payload.brandProfile || {})}
Data Source Context: ${payload.dataSourceContext}
Connected Accounts: ${JSON.stringify(payload.accounts)}
Metrics Summary: ${JSON.stringify(payload.metricsSummary)}
Historical Published Posts (${payload.publishedPosts.length}): ${JSON.stringify(payload.publishedPosts)}
Queued Generated Content Count: ${payload.generatedPostsCount}
Tracked Competitors: ${JSON.stringify(payload.competitors)}`;

  return generateStructuredJson<{
    weeklyStrategy: string[];
    monthlyStrategy: string[];
    contentGaps: string[];
    nextPostsToPublish: Array<{
      title: string;
      platform: string;
      format: string;
      rationale: string;
    }>;
    campaignIdeas: Array<{
      name: string;
      objective: string;
      concept: string;
      platforms: string[];
    }>;
    promotionalOpportunities: string[];
    audienceGrowthTactics: string[];
    engagementImprovements: string[];
    leadGenerationIdeas: string[];
    competitorDifferentiation: string[];
    performanceFeedbackLoop: {
      dataSourceBasis: string;
      winningPatterns: string[];
      underperformingPatterns: string[];
      adaptiveRuleRecommendations: string[];
    };
  }>(systemInstruction, prompt, {
    type: Type.OBJECT,
    properties: {
      weeklyStrategy: { type: Type.ARRAY, items: { type: Type.STRING } },
      monthlyStrategy: { type: Type.ARRAY, items: { type: Type.STRING } },
      contentGaps: { type: Type.ARRAY, items: { type: Type.STRING } },
      nextPostsToPublish: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            platform: { type: Type.STRING },
            format: { type: Type.STRING },
            rationale: { type: Type.STRING },
          },
          required: ['title', 'platform', 'format', 'rationale'],
        },
      },
      campaignIdeas: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            name: { type: Type.STRING },
            objective: { type: Type.STRING },
            concept: { type: Type.STRING },
            platforms: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: ['name', 'objective', 'concept', 'platforms'],
        },
      },
      promotionalOpportunities: { type: Type.ARRAY, items: { type: Type.STRING } },
      audienceGrowthTactics: { type: Type.ARRAY, items: { type: Type.STRING } },
      engagementImprovements: { type: Type.ARRAY, items: { type: Type.STRING } },
      leadGenerationIdeas: { type: Type.ARRAY, items: { type: Type.STRING } },
      competitorDifferentiation: { type: Type.ARRAY, items: { type: Type.STRING } },
      performanceFeedbackLoop: {
        type: Type.OBJECT,
        properties: {
          dataSourceBasis: { type: Type.STRING },
          winningPatterns: { type: Type.ARRAY, items: { type: Type.STRING } },
          underperformingPatterns: { type: Type.ARRAY, items: { type: Type.STRING } },
          adaptiveRuleRecommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: [
          'dataSourceBasis',
          'winningPatterns',
          'underperformingPatterns',
          'adaptiveRuleRecommendations',
        ],
      },
    },
    required: [
      'weeklyStrategy',
      'monthlyStrategy',
      'contentGaps',
      'nextPostsToPublish',
      'campaignIdeas',
      'promotionalOpportunities',
      'audienceGrowthTactics',
      'engagementImprovements',
      'leadGenerationIdeas',
      'competitorDifferentiation',
      'performanceFeedbackLoop',
    ],
  });
}

