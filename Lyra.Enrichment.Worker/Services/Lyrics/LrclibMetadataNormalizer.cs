namespace Lyra.Enrichment.Worker.Services.Lyrics;

using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

internal static partial class LrclibMetadataNormalizer
{
    [GeneratedRegex(
        @"[\(\[\{][^\)\]\}]*(?:mp3\.pm|mp3|official|lyrics?|audio|video|hd|hq|4k|8d|remaster(?:ed)?|explicit|clean|feat|ft|cover)[^\)\]\}]*[\)\]\}]",
        RegexOptions.IgnoreCase | RegexOptions.Compiled | RegexOptions.CultureInvariant)]
    private static partial Regex NoiseBracketRegex();

    [GeneratedRegex(
        @"\s*[-–—|:]\s*(?:mp3\.pm|mp3|official(?:\s+(?:music\s+)?(?:video|audio))?|lyrics?(?:\s+video)?|audio|video|hd|hq|4k|8d(?:\s+audio)?|remaster(?:ed)?|explicit|clean)\s*$",
        RegexOptions.IgnoreCase | RegexOptions.Compiled | RegexOptions.CultureInvariant)]
    private static partial Regex TrailingNoiseRegex();

    [GeneratedRegex(
        @"\.(?:mp3|flac|wav|m4a|aac|ogg|opus|wma)$",
        RegexOptions.IgnoreCase | RegexOptions.Compiled | RegexOptions.CultureInvariant)]
    private static partial Regex AudioExtensionRegex();

    [GeneratedRegex(@"\s+", RegexOptions.Compiled | RegexOptions.CultureInvariant)]
    private static partial Regex WhitespaceRegex();

    [GeneratedRegex(@"[\._]{2,}", RegexOptions.Compiled | RegexOptions.CultureInvariant)]
    private static partial Regex RepeatedDotsRegex();

    [GeneratedRegex(
        @"[\(\[\{][^\)\]\}]*[\)\]\}]",
        RegexOptions.Compiled | RegexOptions.CultureInvariant)]
    private static partial Regex AnyBracketRegex();

    [GeneratedRegex(@"[^\p{L}\p{Nd}]+", RegexOptions.Compiled | RegexOptions.CultureInvariant)]
    private static partial Regex NonAlphanumericRegex();

    public static string NormalizeTitle(string title) => NormalizeDisplayValue(title);

    public static string NormalizeArtist(string artist) => NormalizeDisplayValue(artist);

    private static readonly string[] TitleArtistSeparators = [" - ", " – ", " — ", " | "];

    /// <summary>
    /// Title usable for a search query when local tags put the artist inside the title, as
    /// "Song - Artist", "Artist - Song" or "Song | Artist". Only a side that actually matches
    /// the credited artist is removed, so genuinely dashed titles survive.
    /// </summary>
    public static string DeriveSearchTitle(string title, string artist)
    {
        var normalizedTitle = NormalizeTitle(title);
        var normalizedArtist = NormalizeArtist(artist);

        if (string.IsNullOrWhiteSpace(normalizedTitle) || string.IsNullOrWhiteSpace(normalizedArtist))
        {
            return normalizedTitle;
        }

        foreach (var separator in TitleArtistSeparators)
        {
            var index = normalizedTitle.IndexOf(separator, StringComparison.Ordinal);
            if (index <= 0)
            {
                continue;
            }

            var prefix = normalizedTitle[..index].Trim();
            var suffix = normalizedTitle[(index + separator.Length)..].Trim();

            if (prefix.Length == 0 || suffix.Length == 0)
            {
                continue;
            }

            // "Song - Artist" is the common filename-derived shape.
            if (LooksLikeArtist(suffix, normalizedArtist))
            {
                return prefix;
            }

            // "Artist - Song" is the other common tag shape.
            if (LooksLikeArtist(prefix, normalizedArtist))
            {
                return suffix;
            }
        }

        return normalizedTitle;
    }

    private static bool LooksLikeArtist(string candidate, string artist)
    {
        var candidateKey = ComparisonKey(candidate);
        var artistKey = ComparisonKey(artist);

        if (candidateKey.Length == 0 || artistKey.Length == 0)
        {
            return false;
        }

        if (string.Equals(candidateKey, artistKey, StringComparison.Ordinal))
        {
            return true;
        }

        var candidateTokens = candidateKey.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        var artistTokens = artistKey.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        var common = candidateTokens.Intersect(artistTokens, StringComparer.Ordinal).Count();
        var shorter = Math.Min(candidateTokens.Length, artistTokens.Length);

        return common >= 2 && (double)common / shorter >= 0.75;
    }

    public static IReadOnlyList<string> SearchTitleVariants(string title, string artist)
    {
        var derived = DeriveSearchTitle(title, artist);
        var candidates = new List<string>();
        AddVariant(candidates, derived);
        AddVariant(candidates, FirstSegment(derived));
        AddVariant(candidates, StripBrackets(derived));
        AddVariant(candidates, FirstSegment(StripBrackets(derived)));
        return candidates;
    }

    private static void AddVariant(List<string> variants, string value)
    {
        var normalized = WhitespaceRegex().Replace(value, " ").Trim(' ', '-', '|', ':');
        if (normalized.Length > 0
            && !variants.Contains(normalized, StringComparer.OrdinalIgnoreCase))
        {
            variants.Add(normalized);
        }
    }

    private static string FirstSegment(string value)
    {
        foreach (var separator in TitleArtistSeparators)
        {
            var index = value.IndexOf(separator, StringComparison.Ordinal);
            if (index > 0)
            {
                return value[..index].Trim();
            }
        }

        return value;
    }

    private static string StripBrackets(string value) =>
        WhitespaceRegex().Replace(AnyBracketRegex().Replace(value, " "), " ").Trim();

    /// <summary>
    /// Album value usable in an exact LRCLIB query. Generic placeholders are omitted
    /// because sending them turns a valid lookup into a guaranteed miss.
    /// </summary>
    public static string? NormalizeAlbumQuery(string? album)
    {
        var normalized = NormalizeDisplayValue(album ?? string.Empty);

        if (string.IsNullOrWhiteSpace(normalized))
        {
            return null;
        }

        var key = ComparisonKey(normalized);
        return key is "unknown" or "unknown album" or "n a" or "none" or "null"
            ? null
            : normalized;
    }

    /// <summary>Aggressive form used only for local comparisons.</summary>
    public static string ComparisonKey(string value)
    {
        var normalized = NormalizeDisplayValue(value);
        var decomposed = normalized.Normalize(NormalizationForm.FormD);
        var builder = new StringBuilder(decomposed.Length);

        foreach (var character in decomposed)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(character) == UnicodeCategory.NonSpacingMark)
            {
                continue;
            }

            builder.Append(character == '&' ? " and " : character.ToString());
        }

        var withoutDiacritics = builder
            .ToString()
            .Normalize(NormalizationForm.FormC)
            .ToLowerInvariant();

        return WhitespaceRegex()
            .Replace(NonAlphanumericRegex().Replace(withoutDiacritics, " "), " ")
            .Trim();
    }

    private static string NormalizeDisplayValue(string value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return string.Empty;
        }

        var normalized = value.Trim();

        for (var pass = 0; pass < 2; pass++)
        {
            normalized = NoiseBracketRegex().Replace(normalized, " ");
            normalized = TrailingNoiseRegex().Replace(normalized, " ");
            normalized = AudioExtensionRegex().Replace(normalized, " ");
            normalized = normalized.Trim();
        }

        normalized = RepeatedDotsRegex().Replace(normalized, " ");
        normalized = WhitespaceRegex().Replace(normalized, " ").Trim();
        return normalized.Trim(' ', '-', '_', '.', ',', ';', ':');
    }
}
