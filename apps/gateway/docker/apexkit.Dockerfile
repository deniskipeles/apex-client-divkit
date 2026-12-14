# The ApexKit server, fetched as the prebuilt release binary (nothing is compiled here).
FROM debian:bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl tar \
 && rm -rf /var/lib/apt/lists/*
COPY scripts/fetch-apexkit.sh /tmp/fetch-apexkit.sh
RUN APEXKIT_DIR=/opt/apexkit bash /tmp/fetch-apexkit.sh
WORKDIR /data
EXPOSE 8090
ENTRYPOINT ["/opt/apexkit/apexkit"]
CMD ["--port", "8090"]
