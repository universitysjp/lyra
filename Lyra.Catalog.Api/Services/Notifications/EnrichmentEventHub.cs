namespace Lyra.Catalog.Api.Services.Notifications;

using System.Collections.Concurrent;
using System.Threading.Channels;

/// <summary>One owned track that just finished enrichment.</summary>
public sealed record EnrichmentEvent(Guid TrackId, string LocalTrackId);

/// <summary>
/// Per-user fan-out for live enrichment notifications. This is an in-process hub: it works for
/// a single Catalog instance and does not survive a restart. A multi-instance deployment would
/// need a shared backplane (Redis pub/sub or Postgres LISTEN/NOTIFY) behind this interface.
/// </summary>
public interface IEnrichmentEventHub
{
    EnrichmentSubscription Subscribe(Guid userId);

    void Publish(Guid userId, EnrichmentEvent enrichmentEvent);
}

public sealed class EnrichmentSubscription : IDisposable
{
    private readonly Action _dispose;

    public EnrichmentSubscription(ChannelReader<EnrichmentEvent> reader, Action dispose)
    {
        Reader = reader;
        _dispose = dispose;
    }

    public ChannelReader<EnrichmentEvent> Reader { get; }

    public void Dispose() => _dispose();
}

public sealed class EnrichmentEventHub : IEnrichmentEventHub
{
    private readonly ConcurrentDictionary<
        Guid,
        ConcurrentDictionary<Guid, Channel<EnrichmentEvent>>> _subscribers = new();

    public EnrichmentSubscription Subscribe(Guid userId)
    {
        var subscriptionId = Guid.NewGuid();
        var channel = Channel.CreateUnbounded<EnrichmentEvent>(new UnboundedChannelOptions
        {
            SingleReader = true,
            SingleWriter = false,
        });
        var channels = _subscribers.GetOrAdd(
            userId,
            _ => new ConcurrentDictionary<Guid, Channel<EnrichmentEvent>>());
        channels[subscriptionId] = channel;

        return new EnrichmentSubscription(channel.Reader, () =>
        {
            if (_subscribers.TryGetValue(userId, out var current))
            {
                current.TryRemove(subscriptionId, out _);

                if (current.IsEmpty)
                {
                    _subscribers.TryRemove(userId, out _);
                }
            }

            channel.Writer.TryComplete();
        });
    }

    public void Publish(Guid userId, EnrichmentEvent enrichmentEvent)
    {
        if (!_subscribers.TryGetValue(userId, out var channels))
        {
            return;
        }

        foreach (var channel in channels.Values)
        {
            channel.Writer.TryWrite(enrichmentEvent);
        }
    }
}
