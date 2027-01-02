FROM public.ecr.aws/docker/library/python:3.12-slim AS vendor
WORKDIR /src
COPY cad/webcad/fetch_runtime.py /src/
RUN python fetch_runtime.py
COPY cad/freeshape /src/freeshape
RUN apt-get update && apt-get install -y --no-install-recommends libegl1 libgl1 libdbus-1-3 libfontconfig1 libxkbcommon0 libglib2.0-0t64 fonts-dejavu-core fonts-liberation && rm -rf /var/lib/apt/lists/* \
 && pip install --no-cache-dir PySide6-Essentials==6.10.2
COPY cad/webcad/export_icons.py cad/webcad/polden_icons.py /src/
RUN QT_QPA_PLATFORM=offscreen python export_icons.py
COPY cad/webcad/export_fonts.py /src/
RUN cd /site && python /src/export_fonts.py
COPY LICENSE /site/LICENSE-FreeShape
COPY cad/THIRD-PARTY-NOTICES.txt /site/THIRD-PARTY-NOTICES.txt
COPY cad/webcad/licenses/ /site/licenses/
COPY cad/webcad/bridge.py /site/bridge.py
COPY cad/webcad/site/ /site/
COPY shared/navigation.js shared/navigation.css /site/platform/
RUN python -c "import shutil; shutil.make_archive('/site/freeshape','zip','/src','freeshape')" \
 && python -c "import pathlib,json; p=pathlib.Path('/site'); (p/'offline-files.json').write_text(json.dumps(sorted(str(x.relative_to(p)) for x in p.rglob('*') if x.is_file())))"
FROM public.ecr.aws/docker/library/golang:1.25-alpine AS server
WORKDIR /src/server
COPY cad/server/go.mod cad/server/go.sum ./
RUN go mod download
COPY cad/server/ ./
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

FROM public.ecr.aws/docker/library/alpine:3.22
LABEL org.opencontainers.image.title="Полдень-САПР" \
      org.opencontainers.image.description="Local-first parametric CAD in the browser" \
      org.opencontainers.image.source="https://github.com/mirivlad/polden" \
      org.opencontainers.image.licenses="GPL-3.0-or-later"
RUN mkdir -p /data && chown 10001:10001 /data
COPY --from=server /polden /usr/local/bin/polden
COPY --chmod=755 shared/start-site /opt/polden/start-site
COPY --from=vendor /site/ /usr/share/polden/
COPY --from=server /go-licenses/ /usr/share/polden/licenses/go/
USER 10001:10001
ENV POLDEN_LISTEN=:8080
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
ENTRYPOINT ["/usr/local/bin/polden"]
