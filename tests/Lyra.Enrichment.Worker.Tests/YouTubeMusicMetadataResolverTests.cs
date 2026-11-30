namespace Lyra.Enrichment.Worker.Tests;

using System.Net;
using System.Text;
using System.Text.Json;
using Lyra.Enrichment.Worker.Configuration;
using Lyra.Enrichment.Worker.Services.Metadata;
using Lyra.Enrichment.Worker.Tests.TestDoubles;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;
using Xunit;

public class YouTubeMusicMetadataResolverTests
{
    [Fact]
    public async Task ResolveAsync_UsesFirstSongResultAndParsesMetadata()
    {
        var handler = SearchHandler([
            ("Bambara Nade", "Bachi Susan, Keshan Perera", "Bambara Nade", "3:39")
        ]);
        using var cache = new MemoryCache(new MemoryCacheOptions());
        var resolver = CreateResolver(handler, cache);

        var resolved = Assert.Single(await resolver.ResolveAsync(
            "bambara-nade-bachi-susan-shanika-madumali",
            "Bachi Susan & Shanika Madumali",
            null,
            222,
            CancellationToken.None));

        Assert.Equal("Bambara Nade", resolved.Title);
        Assert.Equal("Bachi Susan, Keshan Perera", resolved.Artist);
        Assert.Equal("Bambara Nade", resolved.Album);
        Assert.Equal(219, resolved.DurationSeconds);
        Assert.True(resolved.Confidence >= 0.9);

        var request = Assert.Single(handler.Requests);
        Assert.Equal("/youtubei/v1/search", request.RequestUri?.AbsolutePath);
        var body = await request.Content!.ReadAsStringAsync();
        Assert.Contains("\"params\":\"EgWKAQIIAWoMEA4QChADEAQQCRAF\"", body);
        Assert.Contains("bambara nade", body, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("bambara-nade", body, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task ResolveAsync_WrongSongFromSameArtistAndDurationIsSkipped()
    {
        var handler = SearchHandler([
            ("Ran Meevitha", "Amal Perera", "Ran Meevitha", "4:25"),
            ("Viraga Ragaya", "Amal Perera", "Viraga Ragaya", "4:25")
        ]);
        using var cache = new MemoryCache(new MemoryCacheOptions());
        var resolver = CreateResolver(handler, cache);

        var resolved = Assert.Single(await resolver.ResolveAsync(
            "Viraga Ragaya",
            "Amal Perera",
            null,
            265,
            CancellationToken.None));

        Assert.Equal("Viraga Ragaya", resolved.Title);
        Assert.Equal("Amal Perera", resolved.Artist);
    }

    [Fact]
    public async Task ResolveAsync_SkipsWrongSongAndUsesNextCandidate()
    {
        var handler = SearchHandler([
            ("Sansara Sihine", "SANUKA", "Sansara Sihine", "3:42"),
            ("Bambara Nade", "Keshan Perera", "Bambara Nade", "3:42")
        ]);
        using var cache = new MemoryCache(new MemoryCacheOptions());
        var resolver = CreateResolver(handler, cache);

        var resolved = Assert.Single(await resolver.ResolveAsync(
            "Bambara Nade",
            "Keshan Perera",
            null,
            222,
            CancellationToken.None));

        Assert.Equal("Bambara Nade", resolved.Title);
        Assert.Equal("Keshan Perera", resolved.Artist);
    }

    [Fact]
    public async Task ResolveAsync_CachesSuccessAndMisses()
    {
        var handler = SearchHandler([
            ("Bambara Nade", "Keshan Perera", "Bambara Nade", "3:42")
        ]);
        using var cache = new MemoryCache(new MemoryCacheOptions());
        var resolver = CreateResolver(handler, cache);

        var first = await resolver.ResolveAsync(
            "Bambara Nade", "Keshan Perera", null, 222, CancellationToken.None);
        var second = await resolver.ResolveAsync(
            "Bambara Nade", "Keshan Perera", null, 222, CancellationToken.None);

        Assert.NotEmpty(first);
        Assert.Equal(first, second);
        Assert.Single(handler.Requests);
    }

    [Fact]
    public async Task ResolveAsync_UpstreamFailureReturnsNull()
    {
        var handler = new RecordingHttpMessageHandler((_, _) =>
            Task.FromResult(new HttpResponseMessage(HttpStatusCode.InternalServerError)));
        using var cache = new MemoryCache(new MemoryCacheOptions());
        var resolver = CreateResolver(handler, cache);

        var resolved = await resolver.ResolveAsync(
            "Bambara Nade", "Keshan Perera", null, 222, CancellationToken.None);

        Assert.Empty(resolved);
    }

    [Fact]
    public async Task ResolveAsync_DisabledMakesNoRequest()
    {
        var handler = SearchHandler([]);
        using var cache = new MemoryCache(new MemoryCacheOptions());
        var resolver = CreateResolver(handler, cache, options => options.Enabled = false);

        var resolved = await resolver.ResolveAsync(
            "Bambara Nade", "Keshan Perera", null, 222, CancellationToken.None);

        Assert.Empty(resolved);
        Assert.Empty(handler.Requests);
    }

    private static YouTubeMusicMetadataResolver CreateResolver(
        RecordingHttpMessageHandler handler,
        IMemoryCache cache,
        Action<YouTubeMusicOptions>? configure = null)
    {
        var options = new YouTubeMusicOptions
        {
            BaseUrl = "http://localhost",
            ClientVersion = "1.20261129.01.00"
        };
        configure?.Invoke(options);

        var httpClient = new HttpClient(handler)
        {
            BaseAddress = new Uri(options.BaseUrl.TrimEnd('/') + "/")
        };

        return new YouTubeMusicMetadataResolver(
            httpClient,
            Options.Create(options),
            cache);
    }

    private static RecordingHttpMessageHandler SearchHandler(
        IReadOnlyList<(string Title, string Artist, string Album, string Duration)> results) =>
        new((_, _) => Task.FromResult(JsonResponse(SearchJson(results))));

    private static string SearchJson(
        IReadOnlyList<(string Title, string Artist, string Album, string Duration)> results)
    {
        var items = results.Select(result => new
        {
            musicResponsiveListItemRenderer = new
            {
                flexColumns = new object[]
                {
                    new
                    {
                        musicResponsiveListItemFlexColumnRenderer = new
                        {
                            text = new
                            {
                                runs = new[] { new { text = result.Title } }
                            }
                        }
                    },
                    new
                    {
                        musicResponsiveListItemFlexColumnRenderer = new
                        {
                            text = new
                            {
                                runs = new object[]
                                {
                                    new { text = result.Artist },
                                    new { text = " • " },
                                    new { text = result.Album },
                                    new { text = " • " },
                                    new { text = result.Duration }
                                }
                            }
                        }
                    }
                }
            }
        });

        var root = new
        {
            contents = new
            {
                tabbedSearchResultsRenderer = new
                {
                    tabs = new[]
                    {
                        new
                        {
                            tabRenderer = new
                            {
                                content = new
                                {
                                    sectionListRenderer = new
                                    {
                                        contents = new[]
                                        {
                                            new
                                            {
                                                musicShelfRenderer = new
                                                {
                                                    contents = items
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        };

        return JsonSerializer.Serialize(root);
    }

    private static HttpResponseMessage JsonResponse(string json) =>
        new(HttpStatusCode.OK)
        {
            Content = new StringContent(json, Encoding.UTF8, "application/json")
        };
}
