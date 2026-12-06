# syntax=docker/dockerfile:1
# One image definition for every Lyra .NET service. Build from the repository root:
#   docker build -f clients/lyra-desktop/backend/Dockerfile --build-arg PROJECT=Lyra.Gateway .
ARG PROJECT
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
ARG PROJECT
WORKDIR /src
COPY . .
RUN test -n "${PROJECT}" \
    && dotnet publish "${PROJECT}/${PROJECT}.csproj" \
        -c Release \
        -o /out \
        /p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS final
ARG PROJECT
WORKDIR /app
ENV PROJECT=${PROJECT}
ENV ASPNETCORE_URLS=http://0.0.0.0:8080
ENV DOTNET_EnableDiagnostics=0
# Used by the compose healthchecks. The base image has no HTTP client.
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /out .
EXPOSE 8080
ENTRYPOINT ["sh", "-c", "exec dotnet \"${PROJECT}.dll\""]
