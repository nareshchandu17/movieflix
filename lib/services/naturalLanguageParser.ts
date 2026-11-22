/**
 * @file naturalLanguageParser.ts
 * @description Natural language query parser for movie discovery searches
 * Extracts structured filters from natural language queries
 * 
 * @author CHANDU NARESH <nareshchandu27@gmail.com>
 * @copyright (c) 2026 MovieFlix. All rights reserved.
 */

import { z } from "zod";

// TMDB Genre ID Mapping
export const GENRE_MAPPING: Record<string, number> = {
  "action": 28,
  "adventure": 12,
  "animation": 16,
  "comedy": 35,
  "crime": 80,
  "documentary": 99,
  "drama": 18,
  "family": 10751,
  "fantasy": 14,
  "history": 36,
  "horror": 27,
  "music": 10402,
  "mystery": 9648,
  "romance": 10749,
  "science fiction": 878,
  "sci-fi": 878,
  "thriller": 53,
  "war": 10752,
  "western": 37,
  "tv movie": 10770,
  // Additional genre mappings
  "action & adventure": 10759,
  "kids": 10762,
  "news": 10763,
  "reality": 10764,
  "soap": 10766,
  "talk": 10767,
  "politics": 10768
};

// Mood/Theme Keyword Mappings
export const MOOD_KEYWORDS: Record<string, number[]> = {
  "feel good": [155202, 180547],
  "sad": [18073, 155146],
  "mind bending": [10065, 14909, 232635],
  "dark": [10183, 9820, 155127],
  "romantic": [10749, 9840],
  "inspiring": [18073, 10751],
  "scary": [27, 232635],
  "funny": [35, 155202],
  "action packed": [28, 180547],
  "emotional": [18, 10749],
  "intense": [53, 28],
  "relaxing": [35, 10751],
  "suspenseful": [53, 9648],
  "uplifting": [10751, 155202]
};

export const THEME_KEYWORDS: Record<string, number[]> = {
  "time travel": [9840, 4379],
  "space": [3205, 161176],
  "alien": [1646, 14909],
  "zombie": [12377, 14512],
  "survival": [10349],
  "revenge": [1460, 10712],
  "heist": [9748, 14457],
  "superhero": [9715, 180734],
  "vampire": [3133],
  "magic": [2343],
  "ai": [10851, 6220],
  "artificial intelligence": [10851, 6220],
  "cyberpunk": [878, 28],
  "post-apocalyptic": [878, 28],
  "dystopian": [878, 53],
  "historical": [36, 18],
  "biographical": [36, 18],
  "sports": [28, 35],
  "musical": [10402, 35],
  "political": [10768, 18],
  "religious": [99, 18],
  "military": [10752, 28],
  "espionage": [53, 9648],
  "detective": [80, 9648],
  "legal": [80, 18],
  "medical": [18, 99]
};

// Situation/Context Keyword Mappings
export const SITUATION_KEYWORDS: Record<string, { genres?: number[], keywords?: number[], adult?: string }> = {
  "date night": { genres: [10749, 35] },
  "kids": { genres: [16, 10751], adult: 'false' },
  "family": { genres: [10751], adult: 'false' },
  "with friends": { genres: [35, 28, 53] },
  "late night": { genres: [27, 53] },
  "relaxing": { genres: [35, 10749] },
  "weekend": { genres: [35, 28] },
  "movie night": { genres: [28, 35] }
};

// Language code mapping
export const LANGUAGE_MAPPING: Record<string, string> = {
  "english": "en",
  "spanish": "es", 
  "french": "fr",
  "german": "de",
  "italian": "it",
  "japanese": "ja",
  "korean": "ko",
  "chinese": "zh",
  "hindi": "hi",
  "portuguese": "pt",
  "russian": "ru",
  "arabic": "ar",
  "turkish": "tr",
  "polish": "pl",
  "dutch": "nl",
  "swedish": "sv",
  "norwegian": "no",
  "danish": "da",
  "finnish": "fi"
};

// Zod schema for parsed query validation
export const ParsedQuerySchema = z.object({
  intent: z.enum(["SEARCH", "DISCOVER", "PERSON"]),
  media_type: z.enum(["movie", "tv", "multi"]).default("multi"),
  genres: z.array(z.number()).optional(),
  year_from: z.number().optional(),
  year_to: z.number().optional(),
  rating_min: z.number().optional(),
  rating_max: z.number().optional(),
  runtime_max: z.number().optional(),
  runtime_min: z.number().optional(),
  language: z.string().optional(),
  keywords: z.array(z.number()).optional(),
  people: z.array(z.string()).optional(),
  sort_by: z.string().optional(),
  original_query: z.string(),
  remaining_query: z.string()
});

export type ParsedQuery = z.infer<typeof ParsedQuerySchema>;

export class NaturalLanguageParser {
  /**
   * Parse natural language query into structured search parameters
   */
  static parse(query: string): ParsedQuery {
    const originalQuery = query.trim();
    const lowerQuery = originalQuery.toLowerCase();
    
    // Default result
    const result: ParsedQuery = {
      intent: "SEARCH",
      media_type: "multi",
      original_query: originalQuery,
      remaining_query: originalQuery
    };

    // Check if this is a person search
    if (this.isPersonSearch(lowerQuery)) {
      result.intent = "PERSON";
      result.people = this.extractPeople(lowerQuery);
      result.remaining_query = this.removePeople(lowerQuery, result.people);
      return result;
    }

    // Extract genres (handle multiple genres)
    const genres = this.extractGenres(lowerQuery);
    if (genres.length > 0) {
      result.genres = genres;
      result.intent = "DISCOVER";
      result.media_type = "movie"; // Default to movie for genre searches
    }

    // Extract year ranges
    const yearRange = this.extractYearRange(lowerQuery);
    if (yearRange) {
      result.year_from = yearRange.from;
      result.year_to = yearRange.to;
      result.intent = "DISCOVER";
    } else {
      // Try to extract individual year mentions that didn't match decade pattern
      const yearMatch = lowerQuery.match(/\b(19|20)\d{2}\b/);
      if (yearMatch) {
        const year = parseInt(yearMatch[0]);
        result.year_from = year;
        result.year_to = year;
        result.intent = "DISCOVER";
      }
    }

    // Extract rating filters
    const ratingRange = this.extractRatingRange(lowerQuery);
    if (ratingRange) {
      result.rating_min = ratingRange.min;
      result.rating_max = ratingRange.max;
      result.intent = "DISCOVER";
    }

    // Extract runtime (both min and max)
    const runtime = this.extractRuntime(lowerQuery);
    if (runtime) {
      result.runtime_max = runtime.max;
      result.runtime_min = runtime.min;
      result.intent = "DISCOVER";
    }

    // Extract language
    const language = this.extractLanguage(lowerQuery);
    if (language) {
      result.language = language;
      result.intent = "DISCOVER";
    }

    // Extract keywords/themes
    const keywords = this.extractKeywords(lowerQuery);
    if (keywords.length > 0) {
      result.keywords = keywords;
      result.intent = "DISCOVER";
    }

    // Extract situation/context keywords
    const situationFilters = this.extractSituationKeywords(lowerQuery);
    if (situationFilters.genres && situationFilters.genres.length > 0) {
      result.genres = [...new Set([...(result.genres || []), ...situationFilters.genres])];
      result.intent = "DISCOVER";
    }
    if (situationFilters.keywords && situationFilters.keywords.length > 0) {
      result.keywords = [...new Set([...(result.keywords || []), ...situationFilters.keywords])];
      result.intent = "DISCOVER";
    }

    // Determine sort order based on query
    result.sort_by = this.determineSortOrder(lowerQuery);

    // Clean remaining query for potential fallback search
    result.remaining_query = this.cleanRemainingQuery(lowerQuery, result);

    // Intent refinement: if we have meaningful filters, keep as DISCOVER
    // Only switch to SEARCH if we have very few filters and remaining query looks like a title
    const hasFilters = (result.genres && result.genres.length > 0) ||
                       result.year_from !== undefined ||
                       result.rating_min !== undefined ||
                       result.runtime_max !== undefined ||
                       result.runtime_min !== undefined ||
                       result.language !== undefined ||
                       (result.keywords && result.keywords.length > 0) ||
                       (result.people && result.people.length > 0);

    if (result.intent === "DISCOVER" && !hasFilters) {
      // No meaningful filters extracted, treat as regular search
      result.intent = "SEARCH";
    } else if (result.intent === "DISCOVER" && result.remaining_query.length > 3) {
      // Has filters but also remaining text - check if it's a title
      if (this.looksLikeTitle(result.remaining_query) && !hasFilters) {
        result.intent = "SEARCH";
      }
    }

    return result;
  }

  /**
   * Check if query is searching for a person
   */
  private static isPersonSearch(query: string): boolean {
    const personPatterns = [
      /^(movies|films) by /i,
      /^(movies|films) with /i,
      /^(movies|films) starring /i,
      /directed by /i,
      /^director /i,
      /^actor /i,
      /^actress /i
    ];
    return personPatterns.some(pattern => pattern.test(query));
  }

  /**
   * Extract person names from query
   */
  private static extractPeople(query: string): string[] {
    const patterns = [
      /(?:movies|films) (?:by|with|starring) (.+?)(?:$| from| with| rated| under)/i,
      /directed by (.+?)(?:$| from| with| rated| under)/i,
      /^(?:director|actor|actress) (.+)/i
    ];

    for (const pattern of patterns) {
      const match = query.match(pattern);
      if (match && match[1]) {
        return [match[1].trim()];
      }
    }
    return [];
  }

  /**
   * Remove person names from query
   */
  private static removePeople(query: string, people: string[]): string {
    let cleaned = query;
    people.forEach(person => {
      cleaned = cleaned.replace(new RegExp(person, 'gi'), '');
    });
    return cleaned.replace(/^(movies|films) (?:by|with|starring|directed by)/i, '')
                  .replace(/^(director|actor|actress)/i, '')
                  .trim();
  }

  /**
   * Extract genres from query
   */
  private static extractGenres(query: string): number[] {
    const genres: number[] = [];
    
    for (const [genreName, genreId] of Object.entries(GENRE_MAPPING)) {
      if (query.includes(genreName)) {
        genres.push(genreId);
      }
    }

    return [...new Set(genres)]; // Remove duplicates
  }

  /**
   * Extract year range from query
   */
  private static extractYearRange(query: string): { from: number; to: number } | null {
    // Handle decades: "2020s", "1990s", "90s", "202s" (typo handling)
    // Match patterns like "90s", "20s", "202s", "2020s" 
    // Updated regex to handle both "90s" and "202s" patterns
    const decadeMatch = query.match(/(\d{1,4})0?s/i);
    if (decadeMatch) {
      const decadeStr = decadeMatch[1];
      
      let fromYear: number;
      
      if (decadeStr.length === 1) {
        // "9s" -> 1990s, "2s" -> 2020s (single digit indicates decade)
        const decadeNum = parseInt(decadeStr);
        fromYear = decadeNum >= 5 ? 1900 + decadeNum * 10 : 2000 + decadeNum * 10;
      } else if (decadeStr.length === 2) {
        // "90s" -> 1990s, "20s" -> 2020s (two digits indicate decade)
        const decadeNum = parseInt(decadeStr);
        fromYear = decadeNum >= 50 ? 1900 + decadeNum : 2000 + decadeNum;
      } else if (decadeStr.length === 3) {
        // "202s" -> interpret as 2020s (user meant 2020s but missed the 0)
        // Take first 2 digits ("20") and make it 2020s
        const firstTwo = parseInt(decadeStr.substring(0, 2));
        fromYear = 2000 + firstTwo;
      } else {
        // "2020s" - shouldn't match this regex but handle gracefully
        // Take first 3 digits and append 0 (e.g., "202" -> 2020)
        const firstThree = parseInt(decadeStr.substring(0, 3));
        fromYear = firstThree * 10;
      }
      
      return {
        from: fromYear,
        to: fromYear + 9
      };
    }

    // Handle specific year ranges: "2020 to 2025", "from 2020 to 2025"
    const rangeMatch = query.match(/(?:from )?(\d{4})\s*(?:to|-)\s*(\d{4})/i);
    if (rangeMatch) {
      return {
        from: parseInt(rangeMatch[1]),
        to: parseInt(rangeMatch[2])
      };
    }

    // Handle "from year", "after year", "since year"
    const fromMatch = query.match(/(?:from|after|since)\s*(\d{4})/i);
    if (fromMatch) {
      const year = parseInt(fromMatch[1]);
      return {
        from: year,
        to: new Date().getFullYear() + 1
      };
    }

    // Handle "before year"
    const beforeMatch = query.match(/before\s*(\d{4})/i);
    if (beforeMatch) {
      const year = parseInt(beforeMatch[1]);
      return {
        from: 1900, // Reasonable start
        to: year - 1
      };
    }

    // Handle single year: "from 2020", "in 2020", "2020 movies"
    const yearMatch = query.match(/(?:from|in)?\s*(\d{4})s?\s*(?:movies|films)?$/i);
    if (yearMatch) {
      const year = parseInt(yearMatch[1]);
      return {
        from: year,
        to: year
      };
    }

    return null;
  }

  /**
   * Extract rating range from query
   */
  private static extractRatingRange(query: string): { min: number; max: number } | null {
    // Handle "rating above X", "rated above X", "X+ rating"
    const aboveMatch = query.match(/(?:rating|rated)\s*(?:above|greater than|>)\s*(\d+(?:\.\d+)?)/i);
    if (aboveMatch) {
      return {
        min: parseFloat(aboveMatch[1]),
        max: 10
      };
    }

    // Handle "rating below X", "rated below X"
    const belowMatch = query.match(/(?:rating|rated)\s*(?:below|less than|<)\s*(\d+(?:\.\d+)?)/i);
    if (belowMatch) {
      return {
        min: 0,
        max: parseFloat(belowMatch[1])
      };
    }

    // Handle "rating X+", "X+"
    const plusMatch = query.match(/(?:rating\s*)?(\d+(?:\.\d+)?)\+/i);
    if (plusMatch) {
      return {
        min: parseFloat(plusMatch[1]),
        max: 10
      };
    }

    // Handle "rating X to Y", "rated between X and Y"
    const rangeMatch = query.match(/(?:rating|rated)\s*(?:between|from)\s*(\d+(?:\.\d+)?)\s*(?:to|and|-)\s*(\d+(?:\.\d+)?)/i);
    if (rangeMatch) {
      return {
        min: parseFloat(rangeMatch[1]),
        max: parseFloat(rangeMatch[2])
      };
    }

    // Handle "rated X", "with rating X"
    const singleMatch = query.match(/(?:rated|with rating|rating)\s*(\d+(?:\.\d+)?)/i);
    if (singleMatch) {
      return {
        min: parseFloat(singleMatch[1]),
        max: 10
      };
    }

    return null;
  }

  /**
   * Extract runtime constraint from query
   */
  private static extractRuntime(query: string): { min: number; max: number } | null {
    let minRuntime: number | null = null;
    let maxRuntime: number | null = null;

    // Handle "under X hours/minutes"
    const underMatch = query.match(/under\s*(\d+)\s*(hour|hours|minute|minutes|min|mins)/i);
    if (underMatch) {
      const value = parseInt(underMatch[1]);
      const minutes = underMatch[2].toLowerCase().startsWith('hour') ? value * 60 : value;
      maxRuntime = minutes;
    }

    // Handle "less than X hours/minutes"
    const lessMatch = query.match(/less than\s*(\d+)\s*(hour|hours|minute|minutes|min|mins)/i);
    if (lessMatch) {
      const value = parseInt(lessMatch[1]);
      const minutes = lessMatch[2].toLowerCase().startsWith('hour') ? value * 60 : value;
      maxRuntime = minutes;
    }

    // Handle "more than X hours/minutes"
    const moreMatch = query.match(/more than\s*(\d+)\s*(hour|hours|minute|minutes|min|mins)/i);
    if (moreMatch) {
      const value = parseInt(moreMatch[1]);
      const minutes = moreMatch[2].toLowerCase().startsWith('hour') ? value * 60 : value;
      minRuntime = minutes;
    }

    // Handle "at least X hours/minutes"
    const atLeastMatch = query.match(/at least\s*(\d+)\s*(hour|hours|minute|minutes|min|mins)/i);
    if (atLeastMatch) {
      const value = parseInt(atLeastMatch[1]);
      const minutes = atLeastMatch[2].toLowerCase().startsWith('hour') ? value * 60 : value;
      minRuntime = minutes;
    }

    // Handle "X hours or less"
    const orLessMatch = query.match(/(\d+)\s*(hour|hours)\s*(?:or less|or shorter)/i);
    if (orLessMatch) {
      const value = parseInt(orLessMatch[1]);
      maxRuntime = value * 60;
    }

    // Handle "X hours or more"
    const orMoreMatch = query.match(/(\d+)\s*(hour|hours)\s*(?:or more|or longer)/i);
    if (orMoreMatch) {
      const value = parseInt(orMoreMatch[1]);
      minRuntime = value * 60;
    }

    // Handle range "X to Y hours"
    const rangeMatch = query.match(/(\d+)\s*(?:to|-)\s*(\d+)\s*(hour|hours|minute|minutes|min|mins)/i);
    if (rangeMatch) {
      const minValue = parseInt(rangeMatch[1]);
      const maxValue = parseInt(rangeMatch[2]);
      const unit = rangeMatch[3].toLowerCase();
      const multiplier = unit.startsWith('hour') ? 60 : 1;
      minRuntime = minValue * multiplier;
      maxRuntime = maxValue * multiplier;
    }

    if (minRuntime !== null || maxRuntime !== null) {
      return {
        min: minRuntime || 0,
        max: maxRuntime || 999
      };
    }

    return null;
  }

  /**
   * Extract language from query
   */
  private static extractLanguage(query: string): string | null {
    for (const [languageName, languageCode] of Object.entries(LANGUAGE_MAPPING)) {
      if (query.includes(languageName)) {
        return languageCode;
      }
    }
    return null;
  }

  /**
   * Extract situation/context keywords from query
   */
  private static extractSituationKeywords(query: string): { genres: number[]; keywords: number[] } {
    const result: { genres: number[]; keywords: number[] } = { genres: [], keywords: [] };

    for (const [situation, filters] of Object.entries(SITUATION_KEYWORDS)) {
      if (query.includes(situation)) {
        if (filters.genres) {
          result.genres.push(...filters.genres);
        }
        if (filters.keywords) {
          result.keywords.push(...filters.keywords);
        }
      }
    }

    return result;
  }

  /**
   * Extract mood/theme keywords from query
   */
  private static extractKeywords(query: string): number[] {
    const keywords: number[] = [];

    // Check mood keywords
    for (const [mood, keywordIds] of Object.entries(MOOD_KEYWORDS)) {
      if (query.includes(mood)) {
        keywords.push(...keywordIds);
      }
    }

    // Check theme keywords
    for (const [theme, keywordIds] of Object.entries(THEME_KEYWORDS)) {
      if (query.includes(theme)) {
        keywords.push(...keywordIds);
      }
    }

    // Check for individual keyword mentions
    const keywordPatterns = {
      "cyberpunk": [878, 28],
      "dystopian": [878, 53],
      "biographical": [36, 18],
      "historical": [36, 18],
      "zombie": [12377, 14512],
      "vampire": [3133],
      "superhero": [9715, 180734],
      "time travel": [9840, 4379],
      "space": [3205, 161176],
      "alien": [1646, 14909],
      "heist": [9748, 14457],
      "espionage": [53, 9648],
      "detective": [80, 9648],
      "legal": [80, 18],
      "medical": [18, 99],
      "sports": [28, 35],
      "musical": [10402, 35],
      "political": [10768, 18],
      "religious": [99, 18],
      "military": [10752, 28]
    };

    for (const [keyword, ids] of Object.entries(keywordPatterns)) {
      if (query.includes(keyword)) {
        keywords.push(...ids);
      }
    }

    return [...new Set(keywords)]; // Remove duplicates
  }

  /**
   * Determine sort order based on query intent
   */
  private static determineSortOrder(query: string): string {
    if (query.includes('rating') || query.includes('rated') || query.includes('top')) {
      return 'vote_average.desc';
    }
    if (query.includes('popular') || query.includes('trending')) {
      return 'popularity.desc';
    }
    if (query.includes('recent') || query.includes('new')) {
      return 'primary_release_date.desc';
    }
    return 'popularity.desc'; // Default
  }

  /**
   * Clean remaining query by removing extracted filters
   */
  private static cleanRemainingQuery(query: string, parsed: ParsedQuery): string {
    let cleaned = query;

    // Remove genres
    if (parsed.genres) {
      for (const [genreName] of Object.entries(GENRE_MAPPING)) {
        cleaned = cleaned.replace(new RegExp(genreName, 'gi'), '');
      }
    }

    // Remove year patterns
    cleaned = cleaned.replace(/\d{4}s?/g, '');
    cleaned = cleaned.replace(/from\s*\d{4}/gi, '');
    cleaned = cleaned.replace(/after\s*\d{4}/gi, '');
    cleaned = cleaned.replace(/before\s*\d{4}/gi, '');
    cleaned = cleaned.replace(/in\s*\d{4}/gi, '');

    // Remove rating patterns
    cleaned = cleaned.replace(/rating\s*(?:above|below|between|greater than|less than)?\s*\d+(?:\.\d+)?(?:\s*(?:to|and|-)\s*\d+(?:\.\d+)?)?/gi, '');
    cleaned = cleaned.replace(/rated\s*(?:above|below|between)?\s*\d+(?:\.\d+)?(?:\s*(?:to|and|-)\s*\d+(?:\.\d+)?)?/gi, '');
    cleaned = cleaned.replace(/\d+(?:\.\d+)?\+/g, '');

    // Remove runtime patterns
    cleaned = cleaned.replace(/under\s*\d+\s*(?:hour|hours|minute|minutes|min|mins)/gi, '');
    cleaned = cleaned.replace(/less than\s*\d+\s*(?:hour|hours|minute|minutes|min|mins)/gi, '');
    cleaned = cleaned.replace(/\d+\s*(?:hour|hours)\s*(?:or less|or shorter)/gi, '');

    // Remove common words
    cleaned = cleaned.replace(/movies?/gi, '');
    cleaned = cleaned.replace(/films?/gi, '');
    cleaned = cleaned.replace(/with/gi, '');
    cleaned = cleaned.replace(/from the/gi, '');
    cleaned = cleaned.replace(/from/gi, '');
    cleaned = cleaned.replace(/with/gi, '');
    cleaned = cleaned.replace(/and/gi, '');
    cleaned = cleaned.replace(/the/gi, '');

    return cleaned.trim().replace(/\s+/g, ' ');
  }

  /**
   * Check if remaining query looks like a specific title
   */
  private static looksLikeTitle(query: string): boolean {
    // Single word or short phrase that could be a title
    const words = query.split(' ');
    if (words.length <= 3 && query.length > 2) {
      return true;
    }
    return false;
  }

  /**
   * Convert parsed query to TMDB discover parameters
   */
  static toTMDBDiscoverParams(parsed: ParsedQuery): Record<string, string> {
    const params: Record<string, string> = {
      sort_by: parsed.sort_by || 'popularity.desc',
      page: '1'
    };

    if (parsed.genres && parsed.genres.length > 0) {
      params['with_genres'] = parsed.genres.join(',');
    }

    if (parsed.year_from) {
      params['primary_release_date.gte'] = `${parsed.year_from}-01-01`;
    }

    if (parsed.year_to) {
      params['primary_release_date.lte'] = `${parsed.year_to}-12-31`;
    }

    if (parsed.rating_min) {
      params['vote_average.gte'] = parsed.rating_min.toString();
    }

    if (parsed.rating_max) {
      params['vote_average.lte'] = parsed.rating_max.toString();
    }

    if (parsed.runtime_max) {
      params['with_runtime.lte'] = parsed.runtime_max.toString();
    }

    if (parsed.runtime_min) {
      params['with_runtime.gte'] = parsed.runtime_min.toString();
    }

    if (parsed.language) {
      params['with_original_language'] = parsed.language;
    }

    if (parsed.keywords && parsed.keywords.length > 0) {
      params['with_keywords'] = parsed.keywords.join('|');
    }

    // Add minimum vote count to avoid obscure movies
    params['vote_count.gte'] = '100';

    return params;
  }

  /**
   * Generate cache key for discover queries
   */
  static generateCacheKey(parsed: ParsedQuery): string {
    const parts = ['discover', parsed.media_type];
    
    if (parsed.genres && parsed.genres.length > 0) {
      parts.push(`genres:${parsed.genres.sort().join(',')}`);
    }
    if (parsed.year_from) {
      parts.push(`year_from:${parsed.year_from}`);
    }
    if (parsed.year_to) {
      parts.push(`year_to:${parsed.year_to}`);
    }
    if (parsed.rating_min) {
      parts.push(`rating_min:${parsed.rating_min}`);
    }
    if (parsed.rating_max) {
      parts.push(`rating_max:${parsed.rating_max}`);
    }
    if (parsed.runtime_max) {
      parts.push(`runtime_max:${parsed.runtime_max}`);
    }
    if (parsed.runtime_min) {
      parts.push(`runtime_min:${parsed.runtime_min}`);
    }
    if (parsed.language) {
      parts.push(`language:${parsed.language}`);
    }
    if (parsed.keywords && parsed.keywords.length > 0) {
      parts.push(`keywords:${parsed.keywords.sort().join(',')}`);
    }
    if (parsed.sort_by) {
      parts.push(`sort:${parsed.sort_by}`);
    }
    
    return parts.join(':');
  }

  /**
   * Parse Gemini AI response and merge with local parsing
   */
  static parseGeminiResponse(geminiResponse: any, localParse: ParsedQuery): ParsedQuery {
    if (!geminiResponse || geminiResponse.error) {
      return localParse; // Fallback to local parsing
    }

    const result = { ...localParse };

    // If Gemini suggests DISCOVER intent with filters
    if (geminiResponse.intent === "DISCOVER" && geminiResponse.filters) {
      result.intent = "DISCOVER";
      
      // Merge Gemini filters with local parsing
      const filters = geminiResponse.filters;
      
      if (filters.genres && filters.genres.length > 0) {
        const genreIds = filters.genres
          .map((g: string) => GENRE_MAPPING[g.toLowerCase()])
          .filter((id: number) => !isNaN(id));
        if (genreIds.length > 0) {
          result.genres = [...new Set([...(result.genres || []), ...genreIds])];
        }
      }

      if (filters.year_from) {
        result.year_from = filters.year_from;
      }
      if (filters.year_to) {
        result.year_to = filters.year_to;
      }
      if (filters.rating_min) {
        result.rating_min = filters.rating_min;
      }
      if (filters.rating_max) {
        result.rating_max = filters.rating_max;
      }
      if (filters.runtime_max) {
        result.runtime_max = filters.runtime_max;
      }
      if (filters.language) {
        result.language = filters.language;
      }
      if (filters.people && filters.people.length > 0) {
        result.people = filters.people;
        result.intent = "PERSON";
      }
      if (filters.keywords && filters.keywords.length > 0) {
        const keywordIds = filters.keywords
          .map((k: string) => {
            // Try to find in our keyword mappings
            for (const [key, ids] of Object.entries(THEME_KEYWORDS)) {
              if (k.toLowerCase().includes(key)) return ids;
            }
            for (const [key, ids] of Object.entries(MOOD_KEYWORDS)) {
              if (k.toLowerCase().includes(key)) return ids;
            }
            return null;
          })
          .flat()
          .filter((id: number) => !isNaN(id));
        if (keywordIds.length > 0) {
          result.keywords = [...new Set([...(result.keywords || []), ...keywordIds])];
        }
      }
      if (filters.sort_by) {
        result.sort_by = filters.sort_by;
      }
    }

    return result;
  }
}