FROM public.ecr.aws/docker/library/golang:1.25-alpine AS server
WORKDIR /src/server
COPY build/server/go.mod build/server/go.sum ./
RUN go mod download
COPY build/server/ ./
ENV CGO_ENABLED=0
RUN go test ./... && go build -trimpath -buildvcs=false -o /polden .
RUN mkdir -p /go-licenses && cp "$(go env GOROOT)/LICENSE" /go-licenses/Go-LICENSE \
 && cp "$(go env GOROOT)/PATENTS" /go-licenses/Go-PATENTS \
 && go list -deps -f '{{with .Module}}{{if not .Main}}{{.Path}} {{.Dir}}{{end}}{{end}}' . > /go-license-sources \
 && sort -u /go-license-sources > /go-license-modules \
 && while read -r name directory; do \
     if [ -n "$name" ]; then \
       mkdir -p "/go-licenses/$name"; \
       test -f "$directory/LICENSE" || exit 1; \
       for file in "$directory"/*LICENSE* "$directory"/PATENTS; do \
         if [ -f "$file" ]; then cp "$file" "/go-licenses/$name/" || exit 1; fi; \
       done; \
     fi; \
   done < /go-license-modules

FROM public.ecr.aws/docker/library/nginx:alpine@sha256:25a0ee122bb000ec1286aa01f6dd34c8e01fb1a2c730e723398c513093cdc2c8
COPY nginx.conf /etc/nginx/nginx.conf
COPY dist/ /srv/site/
COPY --chmod=755 start-site /opt/polden/start-site
COPY --from=server /polden /usr/local/bin/polden
COPY --from=server /go-licenses/ /usr/share/licenses/go/
COPY build/session.* /opt/polden/
RUN mkdir -p /data && chown 10001:10001 /data
USER 10001:10001
ENV POLDEN_LISTEN=:8080 POLDEN_ASSETS_DIR=/tmp/site
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
ENTRYPOINT ["/opt/polden/start-site","platform"]
