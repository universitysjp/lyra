namespace Lyra.Catalog.Api.Tests;

using Lyra.Catalog.Api.Services.Notifications;
using Xunit;

public class EnrichmentEventHubTests
{
    [Fact]
    public async Task Publish_DeliversToTheSameUser()
    {
        var hub = new EnrichmentEventHub();
        var userId = Guid.NewGuid();
        using var subscription = hub.Subscribe(userId);
        var enriched = new EnrichmentEvent(Guid.NewGuid(), "local-1");

        hub.Publish(userId, enriched);

        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(2));
        Assert.Equal(enriched, await subscription.Reader.ReadAsync(timeout.Token));
    }

    [Fact]
    public async Task Publish_DoesNotLeakToOtherUsers()
    {
        var hub = new EnrichmentEventHub();
        using var subscription = hub.Subscribe(Guid.NewGuid());

        hub.Publish(Guid.NewGuid(), new EnrichmentEvent(Guid.NewGuid(), "local-1"));

        using var timeout = new CancellationTokenSource(TimeSpan.FromMilliseconds(250));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(
            () => subscription.Reader.ReadAsync(timeout.Token).AsTask());
    }

    [Fact]
    public async Task Dispose_RemovesTheSubscriber()
    {
        var hub = new EnrichmentEventHub();
        var userId = Guid.NewGuid();
        var subscription = hub.Subscribe(userId);

        subscription.Dispose();
        hub.Publish(userId, new EnrichmentEvent(Guid.NewGuid(), "local-1"));

        Assert.True(subscription.Reader.Completion.IsCompleted);
    }
}
