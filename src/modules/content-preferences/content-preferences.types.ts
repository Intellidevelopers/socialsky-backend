export interface UpdateContentPreferencesDTO {
  exploreRegion?: string | null;
  exploreLanguage?: string | null;
  restrictedMode?: boolean;
  autoCaptions?: boolean;
  muteOnOpen?: boolean;
  searchPreferences?: {
    safeSearch?: boolean;
    hideSensitiveContent?: boolean;
    saveSearchHistory?: boolean;
    showTrendingSearches?: boolean;
    showPeopleSuggestions?: boolean;
  };
}

export interface FilterKeywordDTO {
  keyword: string;
}
