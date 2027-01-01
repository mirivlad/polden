FROM public.ecr.aws/docker/library/nginx:alpine@sha256:25a0ee122bb000ec1286aa01f6dd34c8e01fb1a2c730e723398c513093cdc2c8
COPY nginx.conf /etc/nginx/nginx.conf
COPY --chmod=755 start-suite /opt/polden/start-suite
COPY dist/ /srv/sim/
COPY --chmod=755 start-site /opt/polden/start-site
USER 101:101
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
ENTRYPOINT ["nginx","-g","daemon off;"]
