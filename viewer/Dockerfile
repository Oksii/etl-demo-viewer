# The viewer as a folder of static files, in an image that holds nothing else:
#   docker build -f viewer/Dockerfile -t etl-demo-viewer .
#   COPY --from=etl-demo-viewer / /some/folder
FROM --platform=$BUILDPLATFORM node:24-alpine AS ui
WORKDIR /ui
COPY viewer/ui/package.json viewer/ui/package-lock.json ./
RUN npm ci
COPY viewer/ui .
RUN npm run format:check && npm test && npm run build

FROM --platform=$BUILDPLATFORM emscripten/emsdk:7.0.5 AS build
WORKDIR /src
COPY . .
ARG VERSION=dev
ENV CI_ETL_DESCRIBE=v2.86.2 CI_ETL_TAG=v2.86.2
RUN emcmake cmake -S . -B /build -DCMAKE_BUILD_TYPE=Release && cmake --build /build --parallel "$(nproc)"
COPY --from=ui /ui/dist viewer/ui/dist
RUN python3 viewer/pack.py /build /out "$VERSION"
ADD --checksum=sha256:d3dc35ba4745404504ae7bea4733340bf46a48cd99270222c67baf34fe8152de \
	https://raw.githubusercontent.com/Oksii/legacy-configs/cba491c333bc95fd01aece45807da103e8bdf668/commandmaps/zzz_levelshots_b12.pk3 /levelshots.pk3
RUN python3 viewer/levelshots.py /levelshots.pk3 /out

FROM scratch
COPY --from=build /out/ /
