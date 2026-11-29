namespace Lyra.Enrichment.Worker.Tests;

using Lyra.Enrichment.Worker.Services.Lyrics;
using Xunit;

public class LrclibMetadataNormalizerTests
{
    [Theory]
    [InlineData("As long as you love me.. (mp3.pm)", "As long as you love me")]
    [InlineData("Song Title.mp3", "Song Title")]
    [InlineData("Song Title.FLAC", "Song Title")]
    [InlineData("Song Title [Official Video]", "Song Title")]
    [InlineData("Song Title - Official Audio", "Song Title")]
    [InlineData("Song Title (Cover)", "Song Title")]
    [InlineData("Baby (feat. Ludacris)", "Baby")]
    [InlineData("  Repeated   spaces  ", "Repeated spaces")]
    [InlineData("Track (Remastered)", "Track")]
    public void NormalizeTitle_RemovesFileArtifactsAndNoise(
        string input,
        string expected)
    {
        Assert.Equal(expected, LrclibMetadataNormalizer.NormalizeTitle(input));
    }

    [Fact]
    public void ComparisonKey_IsCaseAndDiacriticInsensitive()
    {
        Assert.Equal(
            "sigur ros",
            LrclibMetadataNormalizer.ComparisonKey("  Sigur Rós "));
        Assert.Equal(
            "simon and garfunkel",
            LrclibMetadataNormalizer.ComparisonKey("Simon & Garfunkel"));
    }

    [Fact]
    public void SearchTitleVariants_StripsVideoTitleNoise()
    {
        var variants = LrclibMetadataNormalizer.SearchTitleVariants(
            "Ran Kurahan Mala (රන් කුරහන් මල) - Bathiya & Santhush - Official Music Video | Sinhala Song",
            "M Entertainments");

        Assert.Contains("Ran Kurahan Mala", variants, StringComparer.OrdinalIgnoreCase);
    }

    [Fact]
    public void NormalizeArtist_DoesNotDestroyMeaningfulArtistText()
    {
        Assert.Equal(
            "Bathiya & Santhush",
            LrclibMetadataNormalizer.NormalizeArtist(" Bathiya & Santhush "));
    }

    [Theory]
    [InlineData(
        "Bambara Nade - Bachi Susan & Shanika Madumali",
        "Bachi Susan & Shanika Madumali",
        "Bambara Nade")]
    [InlineData(
        "Bambara Nade - Bachi Susan & Shanika Madhumali",
        "Bachi Susan & Shanika Madumali",
        "Bambara Nade")]
    [InlineData("Bachi Susan - Bambara Nade", "Bachi Susan", "Bambara Nade")]
    [InlineData("Bambara Nade | Bachi Susan", "Bachi Susan", "Bambara Nade")]
    [InlineData(
        "Jeewithe Mage Oya Kiyala (Cover) - Dilhara Nandasiri x Tharu Madhushani",
        "Dilhara Nandasiri x Tharu Madhushani",
        "Jeewithe Mage Oya Kiyala")]
    [InlineData("As Long as You Love Me", "Backstreet Boys", "As Long as You Love Me")]
    [InlineData("Song - Live", "Somebody Else", "Song - Live")]
    public void DeriveSearchTitle_RemovesOnlyMatchingArtistAffixes(
        string title,
        string artist,
        string expected)
    {
        Assert.Equal(expected, LrclibMetadataNormalizer.DeriveSearchTitle(title, artist));
    }
}
