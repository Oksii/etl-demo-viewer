# The viewer as a folder of static files, in an image that holds nothing else:
#   docker build -f viewer/Dockerfile -t etl-demo-viewer .
#   COPY --from=etl-demo-viewer / /some/folder
FROM --platform=$BUILDPLATFORM emscripten/emsdk:7.0.5 AS build
WORKDIR /src
COPY . .
ARG VERSION=dev
ENV CI_ETL_DESCRIBE=v2.86.2 CI_ETL_TAG=v2.86.2
RUN emcmake cmake -S . -B /build -DCMAKE_BUILD_TYPE=Release && cmake --build /build --parallel "$(nproc)"
RUN python3 viewer/pack.py /build /out "$VERSION"

FROM scratch
COPY --from=build /out/ /
