namespace Lyra.Enrichment.Worker.Configuration;

/// <summary>
/// Configuration for the optional YouTube Music metadata resolver. The resolver only
/// searches for canonical track metadata; lyrics always come from LRCLIB.
/// </summary>
public sealed class YouTubeMusicOptions
{
    public const string SectionName = "YouTubeMusic";

    public bool Enabled { get; set; } = true;

    public string BaseUrl { get; set; } = "https://music.youtube.com";

    /// <summary>Public InnerTube web key used by the YouTube Music web client.</summary>
    public string ApiKey { get; set; } = "AIzaSyC9XL3ZjWddXya6X74dJoCTL-WEYFDNX30";

    /// <summary>Blank means "derive from today's UTC date", like ytmusicapi does.</summary>
    public string ClientVersion { get; set; } = string.Empty;

    public string Language { get; set; } = "en";

    public string Region { get; set; } = "US";

    public string UserAgent { get; set; } =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
        "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

    public int RequestTimeoutSeconds { get; set; } = 10;

    /// <summary>How many search results are checked before giving up.</summary>
    public int MaxCandidates { get; set; } = 3;

    public double TitleSimilarityThreshold { get; set; } = 0.9;

    public double ArtistSimilarityThreshold { get; set; } = 0.5;

    public int DurationToleranceSeconds { get; set; } = 5;

    public int SuccessCacheMinutes { get; set; } = 1440;

    public int NegativeCacheMinutes { get; set; } = 360;
}
