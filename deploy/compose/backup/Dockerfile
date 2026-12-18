# Nightly backups for the Compose stack: SQLite files are copied with the online backup API,
# PostgreSQL with pg_dump, everything else in /data as is.
FROM alpine:3.22
RUN apk add --no-cache sqlite postgresql17-client tzdata
COPY backup.sh /usr/local/bin/backup.sh
RUN chmod 0755 /usr/local/bin/backup.sh && mkdir /backups && chown 1000:1000 /backups
USER 1000:1000
ENTRYPOINT ["/usr/local/bin/backup.sh"]
CMD ["schedule"]
