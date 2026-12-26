#!/usr/bin/env bash
# Run in a new scratch directory on Linux. No installation outside this directory.
set -euo pipefail
revision=98802fafdd257a37061a84c67bb4fb80cb71c2ee
mkdir easy
if [[ -n ${SIM_ENGINE_SOURCES:-} ]]; then
  cp -a "$SIM_ENGINE_SOURCES"/. easy/
else
  git -C easy init -q
  git -C easy fetch --depth 1 https://github.com/easyeda/eext-simulation-with-ngspice.git "$revision"
  git -C easy checkout -q --detach FETCH_HEAD
fi
echo "a0d1699af1940b06649276dcd6ff5a566c8c0cad01b2f7b5e99dedbb4d64c19b  easy/third_party/ngspice-46.tar.gz" | sha256sum -c -
tar xf easy/third_party/ngspice-46.tar.gz
mkdir native
(
  cd native
  ../ngspice-46/configure --prefix="$PWD/../install" --without-x --without-readline \
    --enable-xspice --disable-cider --disable-osdi --disable-openmp --disable-klu --disable-debug
  sed -i '/^CFLAGS =/s/$/ -include stdlib.h/' src/xspice/icm/makedefs
  make -j8
  make install
)
(
  cd easy/third_party/emsdk
  python3 emsdk.py install 5.0.7
  python3 emsdk.py activate 5.0.7
)
chmod +x easy/third_party/emsdk/emsdk
source easy/third_party/emsdk/emsdk_env.sh
# The upstream recipe expects a Windows host cmpp.exe. Reuse the native generator.
export HOST_CMPP="$PWD/native/src/xspice/cmpp/cmpp"
test -x "$HOST_CMPP"
cd easy
sed -e 's/^    python - /    python3 - /' \
    -e 's|^  build_windows_cmpp_host$|  mkdir -p "$BUILD_DIR/src/xspice/cmpp/build"\n  cp "$HOST_CMPP" "$BUILD_DIR/src/xspice/cmpp/build/cmpp.exe"|' \
    -e 's/536870912/67108864 -sMAXIMUM_MEMORY=268435456/' \
    -e "s/'FS','ENV'/'FS','ENV','HEAPU8'/" \
    wasm-build/build-ngspice-wasm.sh > wasm-build/linux.sh
if [[ ${SIM_LAB_BUILD:-0} == 1 ]]; then
  # The lab loads only these models, exclusively from /usr/lib/ngspice.
  sed -i -e 's/for model in spice2poly analog digital xtradev xtraevt table tlines;/for model in analog digital;/' \
         -e '/^  if .*spinit_path.*then$/a\    sed -i "/^[[:space:]]*codemodel /d" "$spinit_path"' \
         -e '\|embed_args+=.*@/usr/local/lib/ngspice/|d' wasm-build/linux.sh
fi
JOBS=8 bash wasm-build/linux.sh
