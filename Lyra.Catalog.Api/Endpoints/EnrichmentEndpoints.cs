namespace Lyra.Catalog.Api.Endpoints;

using System.Security.Claims;
using System.Text.Json;
using Lyra.Catalog.Api.Services.Notifications;
using Lyra.Contracts.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Routing;

public static class EnrichmentEndpoints
{
    private static readonly TimeSpan HeartbeatInterval = TimeSpan.FromSeconds(15);

    public static IEndpointRouteBuilder MapEnrichmentEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/catalog/enrichment")
            .RequireAuthorization();

        group.MapGet("/stream", async Task (
            HttpContext context,
            ClaimsPrincipal principal,
            IEnrichmentEventHub hub) =>
        {
            var cancellationToken = context.RequestAborted;
            var userId = principal.GetUserId();

            context.Features.Get<IHttpResponseBodyFeature>()?.DisableBuffering();
            context.Response.StatusCode = StatusCodes.Status200OK;
            context.Response.ContentType = "text/event-stream";
            context.Response.Headers["Cache-Control"] = "no-cache, no-store";
            context.Response.Headers["Pragma"] = "no-cache";
            context.Response.Headers["X-Accel-Buffering"] = "no";

            await context.Response.WriteAsync("retry: 3000\n\n", cancellationToken);
            await context.Response.Body.FlushAsync(cancellationToken);

            using var subscription = hub.Subscribe(userId);

            try
            {
                while (!cancellationToken.IsCancellationRequested)
                {
                    using var wait = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                    wait.CancelAfter(HeartbeatInterval);

                    try
                    {
                        if (!await subscription.Reader.WaitToReadAsync(wait.Token))
                        {
                            break;
                        }

                        while (subscription.Reader.TryRead(out var enriched))
                        {
                            var payload = JsonSerializer.Serialize(new
                            {
                                trackId = enriched.TrackId,
                                localTrackId = enriched.LocalTrackId,
                            });

                            await context.Response.WriteAsync(
                                $"event: track.enriched\ndata: {payload}\n\n",
                                cancellationToken);
                        }
                    }
                    catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
                    {
                        // No event within the heartbeat window; keep the connection alive.
                        await context.Response.WriteAsync(": ping\n\n", cancellationToken);
                    }

                    await context.Response.Body.FlushAsync(cancellationToken);
                }
            }
            catch (OperationCanceledException)
            {
                // The client closed the stream.
            }
        })
        .WithName("StreamEnrichment")
        .WithSummary("Stream enrichment completion events for the signed-in user")
        .Produces(StatusCodes.Status200OK, contentType: "text/event-stream")
        .Produces(StatusCodes.Status401Unauthorized);

        return app;
    }
}
