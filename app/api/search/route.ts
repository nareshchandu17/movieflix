import { NextRequest } from "next/server";
import { SearchSchema } from "@/lib/gateway/schemas";
import { createGatewayResponse, createGatewayError } from "@/lib/gateway/response";
import { gatewayRateLimit, RATE_LIMIT_POLICIES } from "@/lib/gateway/rate-limiter";
import { GatewayClients } from "@/lib/gateway/clients";
import { NaturalLanguageParser, ParsedQuerySchema, ParsedQuery } from "@/lib/services/naturalLanguageParser";

export async function GET(request: NextRequest) {
  const startTime = Date.now();
  const { searchParams } = new URL(request.url);

  // 1. Validation
  const validated = SearchSchema.safeParse({
    query: searchParams.get("query") || searchParams.get("q") || "",
    page: searchParams.get("page"),
    type: searchParams.get("type"),
  });

  if (!validated.success) {
    return createGatewayError("Invalid search parameters", 400);
  }

  const { query, page, type } = validated.data;

  // 2. Rate Limiting
  const ip = request.headers.get("x-forwarded-for") || "127.0.0.1";
  const limit = await gatewayRateLimit(ip, RATE_LIMIT_POLICIES.SEARCH);

  if (!limit.allowed) {
    return createGatewayError("Too many search requests. Please try again in a minute.", 429);
  }

  try {
    // Debug logging in development
    if (process.env.NODE_ENV === 'development') {
      console.log('[Search Pipeline] RAW QUERY:', query);
    }

    // 3. Dual parsing: Local parser + Gemini AI
    let localParsed: ParsedQuery;
    try {
      localParsed = NaturalLanguageParser.parse(query);
      
      // Validate parsed structure
      const validated = ParsedQuerySchema.safeParse(localParsed);
      if (!validated.success) {
        console.warn('[Search Pipeline] Local parser validation failed, using basic search:', validated.error);
        localParsed = {
          intent: "SEARCH",
          media_type: type as any || "multi",
          original_query: query,
          remaining_query: query
        };
      }
    } catch (parseError) {
      console.error('[Search Pipeline] Local parser error, using basic search:', parseError);
      localParsed = {
        intent: "SEARCH",
        media_type: type as any || "multi",
        original_query: query,
        remaining_query: query
      };
    }

    // 4. AI enhancement (only for complex queries)
    let geminiResults: any = null;
    let finalParsed = localParsed;

    if (query.length > 8) {
      try {
        geminiResults = await GatewayClients.gemini.search(query);
        if (geminiResults && !geminiResults.error) {
          finalParsed = NaturalLanguageParser.parseGeminiResponse(geminiResults, localParsed);
        }
      } catch (geminiError) {
        console.warn('[Search Pipeline] Gemini parsing failed, using local parser:', geminiError);
        // Continue with local parsing
      }
    }

    if (process.env.NODE_ENV === 'development') {
      console.log('[Search Pipeline] FINAL PARSED QUERY:', JSON.stringify(finalParsed, null, 2));
    }

    let tmdbResults;
    let semantic_context: any = null;

    // 5. Route to appropriate endpoint based on intent
    if (finalParsed.intent === "DISCOVER") {
      // Use TMDB Discover API for filtered queries
      const discoverParams = NaturalLanguageParser.toTMDBDiscoverParams(finalParsed);
      
      if (process.env.NODE_ENV === 'development') {
        console.log('[Search Pipeline] TMDB ENDPOINT: discover/movie');
        console.log('[Search Pipeline] TMDB PARAMS:', JSON.stringify(discoverParams, null, 2));
      }

      const mediaType = finalParsed.media_type === "tv" ? "tv" : "movie";
      tmdbResults = await GatewayClients.tmdb.discover(mediaType, discoverParams);
      
      semantic_context = {
        parsed_intent: "DISCOVER",
        explanation: `Found movies matching your criteria: ${finalParsed.original_query}`
      } as any;

    } else if (finalParsed.intent === "PERSON") {
      // Handle person search - search for person first, then their movies
      if (finalParsed.people && finalParsed.people.length > 0) {
        const personName = finalParsed.people[0];
        
        if (process.env.NODE_ENV === 'development') {
          console.log('[Search Pipeline] PERSON SEARCH:', personName);
        }

        // Search for the person
        const personResults = await GatewayClients.tmdb.search(personName, 'person', 1);
        
        if (personResults.results && personResults.results.length > 0) {
          const personId = personResults.results[0].id;
          
          // Get person's movie credits
          const creditsUrl = `${process.env.TMDB_API_BASE_URL || 'https://api.themoviedb.org/3'}/person/${personId}/movie_credits`;
          const creditsResponse = await fetch(creditsUrl, {
            headers: {
              'Authorization': `Bearer ${process.env.TMDB_ACCESS_TOKEN}`,
              'Accept': 'application/json'
            }
          });
          
          if (creditsResponse.ok) {
            const creditsData = await creditsResponse.json();
            tmdbResults = {
              results: creditsData.cast || [],
              page: 1,
              total_pages: 1,
              total_results: (creditsData.cast || []).length
            };
            
            semantic_context = {
              parsed_intent: "PERSON",
              person_name: personName,
              explanation: `Movies featuring ${personName}`
            };
          } else {
            // Fallback to regular search if credits fail
            tmdbResults = await GatewayClients.tmdb.search(query, type as any, page);
            semantic_context = null;
          }
        } else {
          // Fallback to regular search if person not found
          tmdbResults = await GatewayClients.tmdb.search(query, type as any, page);
          semantic_context = null;
        }
      } else {
        // Fallback to regular search
        tmdbResults = await GatewayClients.tmdb.search(query, type as any, page);
      }

    } else {
      // 6. Use AI Semantic Analysis results (only for SEARCH intent)
      // If we already have Gemini results from enhancement, use them
      if (geminiResults && geminiResults.intent && ['FORMULA', 'SCENE', 'VIBE'].includes(geminiResults.intent) && geminiResults.suggested_movie_titles && geminiResults.suggested_movie_titles.length > 0) {
        // Magic Search: Fetch exact titles suggested by AI
        const moviePromises = geminiResults.suggested_movie_titles.map((title: string) =>
          GatewayClients.tmdb.search(title, 'movie', 1)
        );
        const specificMovieResults = await Promise.all(moviePromises);

        // Combine results taking the top hit from each search
        const combinedResults = specificMovieResults.map(res => res.results[0]).filter(Boolean);

        tmdbResults = {
          results: combinedResults,
          page: 1,
          total_pages: 1,
          total_results: combinedResults.length
        };
        semantic_context = geminiResults;
      } else {
        // Standard Search Fallback
        tmdbResults = await GatewayClients.tmdb.search(query, type as any, page);
        semantic_context = geminiResults || null;
      }
    }

    if (process.env.NODE_ENV === 'development') {
      console.log('[Search Pipeline] TMDB RESULT COUNT:', tmdbResults.results?.length || 0);
    }

    const data = {
      results: tmdbResults.results,
      pagination: {
        page: tmdbResults.page,
        total_pages: tmdbResults.total_pages,
        total_results: tmdbResults.total_results,
      },
      semantic_context: semantic_context,
    };

    const response = createGatewayResponse(data, {
      source: "live",
      latency: Date.now() - startTime,
    });

    // 7. Set Rate Limit Headers
    response.headers.set("X-RateLimit-Limit", limit.limit.toString());
    response.headers.set("X-RateLimit-Remaining", limit.remaining.toString());

    return response;
  } catch (error: any) {
    console.error("[Gateway Search] Error:", error.message);
    
    // Differentiate between API failures and zero results
    if (error.message.includes('404') || error.message.includes('NOT_FOUND')) {
      return createGatewayError("No results found for your search", 404);
    } else if (error.message.includes('429') || error.message.includes('RATE_LIMIT')) {
      return createGatewayError("Too many requests. Please try again later.", 429);
    } else if (error.message.includes('timeout') || error.message.includes('TIMEOUT')) {
      return createGatewayError("Search request timed out. Please try again.", 504);
    } else {
      return createGatewayError("Search service currently unavailable. Please try again later.", 500);
    }
  }
}
