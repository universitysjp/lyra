namespace Lyra.Enrichment.Worker.Services.Metadata;

using System.Globalization;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Lyra.Enrichment.Worker.Configuration;
using Lyra.Enrichment.Worker.Services.Lyrics;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

/// <summary>
/// Resolves canonical title/artist metadata through YouTube Music's public search endpoint.
/// It deliberately does not fetch lyrics from YouTube Music: LRCLIB remains the lyrics source.
/// </summary>
public sealed class YouTubeMusicMetadataResolver(
    HttpClient httpClient,
    IOptions<YouTubeMusicOptions> options,
    IMemoryCache cache,
    ILogger<YouTubeMusicMetadataResolver>? logger = null) : ITrackMetadataResolver
{
    // YouTube Music's "songs" search filter (the same protobuf params ytmusicapi sends).
    private const string SongsFilterParams = "EgWKAQIIAWoMEA4QChADEAQQCRAF";

    private readonly YouTubeMusicOptions _options = options.Value;

    public async Task<IReadOnlyList<ResolvedTrackQuery>> ResolveAsync(
        string title,
        string artist,
        string? album,
        int durationSeconds,
        CancellationToken ct)
    {
        if (!_options.Enabled || string.IsNullOrWhiteSpace(title))
        {
            return [];
        }

        var searchTitle = LrclibMetadataNormalizer.DeriveSearchTitle(title, artist);
        if (string.IsNullOrWhiteSpace(searchTitle))
        {
            return [];
        }

        var cacheKey = BuildCacheKey(searchTitle, artist, durationSeconds);
        if (cache.TryGetValue(cacheKey, out CachedResolution? cached) && cached is not null)
        {
            return cached.Queries;
        }

        try
        {
            var candidates = await SearchAsync(searchTitle, artist, ct);
            var resolved = new List<ResolvedTrackQuery>();

            foreach (var candidate in candidates.Take(Math.Max(1, _options.MaxCandidates)))
            {
                var confidence = MatchConfidence(searchTitle, artist, durationSeconds, candidate);
                if (confidence is null)
                {
                    continue;
                }

                resolved.Add(new ResolvedTrackQuery(
                    candidate.Title,
                    candidate.Artist,
                    candidate.Album,
                    candidate.DurationSeconds,
                    confidence.Value));

                logger?.LogInformation(
                    "YouTube Music resolved {Title} by {Artist} to {ResolvedTitle} by {ResolvedArtist} (confidence {Confidence}).",
                    searchTitle,
                    artist,
                    candidate.Title,
                    candidate.Artist,
                    Math.Round(confidence.Value, 2));
            }

            if (resolved.Count == 0)
            {
                logger?.LogDebug(
                    "YouTube Music returned no confident match for {Title} by {Artist}.",
                    searchTitle,
                    artist);
            }

            Cache(cacheKey, resolved);
            return resolved;
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception exception) when (exception is HttpRequestException
            or TaskCanceledException
            or JsonException
            or InvalidOperationException)
        {
            // Metadata resolution is an optimization. A resolver outage must never fail enrichment.
            logger?.LogDebug(
                exception,
                "YouTube Music metadata resolution failed for {Title} by {Artist}; continuing without it.",
                searchTitle,
                artist);
            Cache(cacheKey, []);
            return [];
        }
    }

    private async Task<IReadOnlyList<YouTubeMusicCandidate>> SearchAsync(
        string title,
        string artist,
        CancellationToken ct)
    {
        if (httpClient.BaseAddress is null)
        {
            throw new InvalidOperationException("The YouTube Music base address is not configured.");
        }

        var clientVersion = string.IsNullOrWhiteSpace(_options.ClientVersion)
            ? $"1.{DateTime.UtcNow:yyyyMMdd}.01.00"
            : _options.ClientVersion;

        var request = new
        {
            context = new
            {
                client = new
                {
                    clientName = "WEB_REMIX",
                    clientVersion,
                    hl = _options.Language,
                    gl = _options.Region
                }
            },
            query = BuildQuery(title, artist),
            @params = SongsFilterParams
        };

        var path = $"youtubei/v1/search?prettyPrint=false&alt=json&key={Uri.EscapeDataString(_options.ApiKey)}";
        using var response = await httpClient.PostAsJsonAsync(path, request, ct);
        response.EnsureSuccessStatusCode();

        await using var stream = await response.Content.ReadAsStreamAsync(ct);
        using var document = await JsonDocument.ParseAsync(stream, cancellationToken: ct);

        return ParseCandidates(document.RootElement);
    }

    private static string BuildQuery(string title, string artist)
    {
        var cleaned = Regex.Replace(title.Replace('_', ' '), @"(?<=\S)-(?=\S)", " ");
        cleaned = Regex.Replace(cleaned, @"\s+", " ").Trim();

        return string.IsNullOrWhiteSpace(artist)
            || cleaned.Contains(artist, StringComparison.OrdinalIgnoreCase)
                ? cleaned
                : $"{cleaned} {artist}";
    }

    private static IReadOnlyList<YouTubeMusicCandidate> ParseCandidates(JsonElement root)
    {
        var results = new List<YouTubeMusicCandidate>();

        if (!root.TryGetProperty("contents", out var contents))
        {
            return results;
        }

        JsonElement sections;
        if (contents.TryGetProperty("tabbedSearchResultsRenderer", out var tabbed)
            && tabbed.TryGetProperty("tabs", out var tabs)
            && tabs.ValueKind == JsonValueKind.Array
            && tabs.GetArrayLength() > 0
            && tabs[0].TryGetProperty("tabRenderer", out var tab)
            && tab.TryGetProperty("content", out var tabContent)
            && tabContent.TryGetProperty("sectionListRenderer", out var sectionList)
            && sectionList.TryGetProperty("contents", out sections))
        {
            // Parsed below.
        }
        else if (contents.TryGetProperty("sectionListRenderer", out var directSections)
            && directSections.TryGetProperty("contents", out sections))
        {
            // Parsed below.
        }
        else
        {
            return results;
        }

        foreach (var section in sections.EnumerateArray())
        {
            if (!section.TryGetProperty("musicShelfRenderer", out var shelf)
                || !shelf.TryGetProperty("contents", out var shelfContents))
            {
                continue;
            }

            foreach (var item in shelfContents.EnumerateArray())
            {
                if (!item.TryGetProperty("musicResponsiveListItemRenderer", out var renderer))
                {
                    continue;
                }

                var candidate = ParseCandidate(renderer);
                if (candidate is not null)
                {
                    results.Add(candidate);
                }
            }
        }

        return results;
    }

    private static YouTubeMusicCandidate? ParseCandidate(JsonElement renderer)
    {
        if (!renderer.TryGetProperty("flexColumns", out var columns)
            || columns.ValueKind != JsonValueKind.Array
            || columns.GetArrayLength() < 1)
        {
            return null;
        }

        var title = ReadColumnText(columns[0]);
        if (string.IsNullOrWhiteSpace(title))
        {
            return null;
        }

        var segments = columns.GetArrayLength() > 1
            ? ReadSegments(columns[1])
            : new List<string>();

        var durationIndex = segments.FindIndex(segment => TryParseDuration(segment) is not null);
        var duration = durationIndex >= 0 ? TryParseDuration(segments[durationIndex]) : null;
        var metadataSegments = durationIndex >= 0
            ? segments[..durationIndex]
            : segments;

        var artist = metadataSegments.Count > 0 ? metadataSegments[0] : string.Empty;
        var album = metadataSegments.Count > 1 ? metadataSegments[1] : null;

        return new YouTubeMusicCandidate(title, artist, album, duration);
    }

    private static string ReadColumnText(JsonElement column)
    {
        if (!column.TryGetProperty("musicResponsiveListItemFlexColumnRenderer", out var renderer)
            || !renderer.TryGetProperty("text", out var text))
        {
            return string.Empty;
        }

        if (text.TryGetProperty("runs", out var runs)
            && runs.ValueKind == JsonValueKind.Array
            && runs.GetArrayLength() > 0
            && runs[0].TryGetProperty("text", out var first))
        {
            return first.GetString()?.Trim() ?? string.Empty;
        }

        return text.TryGetProperty("simpleText", out var simple)
            ? simple.GetString()?.Trim() ?? string.Empty
            : string.Empty;
    }

    private static List<string> ReadSegments(JsonElement column)
    {
        if (!column.TryGetProperty("musicResponsiveListItemFlexColumnRenderer", out var renderer)
            || !renderer.TryGetProperty("text", out var text)
            || !text.TryGetProperty("runs", out var runs)
            || runs.ValueKind != JsonValueKind.Array)
        {
            return [];
        }

        var segments = new List<string>();
        var current = new StringBuilder();

        foreach (var run in runs.EnumerateArray())
        {
            if (!run.TryGetProperty("text", out var textValue))
            {
                continue;
            }

            var value = textValue.GetString() ?? string.Empty;
            var parts = value.Split('•');
            for (var index = 0; index < parts.Length; index++)
            {
                if (index > 0)
                {
                    AddSegment(segments, current);
                }

                current.Append(parts[index]);
            }
        }

        AddSegment(segments, current);
        return segments;
    }

    private static void AddSegment(List<string> segments, StringBuilder current)
    {
        var value = current.ToString().Trim();
        current.Clear();

        if (value.Length > 0)
        {
            segments.Add(value);
        }
    }

    private static int? TryParseDuration(string value)
    {
        var parts = value.Split(':');
        if (parts.Length is < 2 or > 3)
        {
            return null;
        }

        var total = 0;
        foreach (var part in parts)
        {
            if (!int.TryParse(part, NumberStyles.None, CultureInfo.InvariantCulture, out var number))
            {
                return null;
            }

            total = checked((total * 60) + number);
        }

        return total > 0 ? total : null;
    }

    private double? MatchConfidence(
        string localTitle,
        string localArtist,
        int localDurationSeconds,
        YouTubeMusicCandidate candidate)
    {
        var titleScore = Math.Max(
            TrackTextSimilarity.TitleSimilarity(localTitle, candidate.Title),
            TokenContainment(localTitle, candidate.Title));
        var artistScore = TrackTextSimilarity.ArtistSimilarity(localArtist, candidate.Artist);
        var durationMatches = localDurationSeconds <= 0
            || candidate.DurationSeconds is null
            || Math.Abs(localDurationSeconds - candidate.DurationSeconds.Value)
                <= _options.DurationToleranceSeconds;

        var confidence = Math.Max(titleScore, artistScore);

        if (titleScore >= _options.TitleSimilarityThreshold)
        {
            return confidence;
        }

        // Duration and artist alone are not enough: a completely different song from the
        // same artist can share a length. Require at least some title overlap.
        if (titleScore >= 0.3
            && artistScore >= _options.ArtistSimilarityThreshold
            && durationMatches
            && confidence > 0)
        {
            return confidence;
        }

        return null;
    }

    private static double TokenContainment(string left, string right)
    {
        var leftTokens = LrclibMetadataNormalizer.ComparisonKey(left)
            .Split(' ', StringSplitOptions.RemoveEmptyEntries);
        var rightTokens = LrclibMetadataNormalizer.ComparisonKey(right)
            .Split(' ', StringSplitOptions.RemoveEmptyEntries);

        if (leftTokens.Length == 0 || rightTokens.Length == 0)
        {
            return 0;
        }

        var common = leftTokens.Intersect(rightTokens, StringComparer.Ordinal).Count();
        return (double)common / Math.Min(leftTokens.Length, rightTokens.Length);
    }

    private void Cache(string key, IReadOnlyList<ResolvedTrackQuery> queries)
    {
        var minutes = queries.Count > 0
            ? _options.SuccessCacheMinutes
            : _options.NegativeCacheMinutes;

        if (minutes <= 0)
        {
            return;
        }

        cache.Set(key, new CachedResolution(queries), TimeSpan.FromMinutes(minutes));
    }

    private static string BuildCacheKey(string title, string artist, int durationSeconds) =>
        $"ytmusic:{LrclibMetadataNormalizer.ComparisonKey(title)}|" +
        $"{LrclibMetadataNormalizer.ComparisonKey(artist ?? string.Empty)}|{durationSeconds}";

    private sealed record CachedResolution(IReadOnlyList<ResolvedTrackQuery> Queries);

    private sealed record YouTubeMusicCandidate(
        string Title,
        string Artist,
        string? Album,
        int? DurationSeconds);
}
