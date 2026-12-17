/* Load with Frida in the Android app, rather than running with Node.js. */
'use strict';

Java.perform(() => {
  const Player = Java.use('dev.google.ytvclib.ui.main.PlayerActivity');
  const prepare = Player.N.overload('dev.google.ytvclib.data.model.Stream');
  const select = Player.K.overload('dev.google.ytvclib.data.model.Stream', 'boolean');
  // These raw DEX field names also collide with method names in this build.
  const urlField = Player.class.getDeclaredField('J');
  const agentField = Player.class.getDeclaredField('L');
  urlField.setAccessible(true);
  agentField.setAccessible(true);

  function text(value) {
    return value === null || value === undefined ? null : String(value);
  }

  function readMap(map) {
    const result = Object.create(null);
    if (map === null) return result;
    const keys = map.keySet().iterator();
    let count = 0;
    while (keys.hasNext()) {
      if (count++ >= 128) throw new Error('Header map exceeds 128 entries');
      const key = keys.next();
      result[String(key)] = text(map.get(key));
    }
    return result;
  }

  function describeStream(stream) {
    const result = {
      name: text(stream.getName()),
      url: text(stream.getUrl()),
      urlType: stream.getUrlType(),
      userAgent: text(stream.getUserAgent()),
      headers: readMap(stream.getHeaders()),
    };
    const drm = stream.getDrm();
    result.drm = drm === null ? null : {
      type: text(drm.getType()),
      license: text(drm.getLicense()),
      requestProperties: readMap(drm.getRequestProperties()),
    };
    return result;
  }

  function emit(capture) {
    try {
      console.log(JSON.stringify(capture));
    } catch (_) {
      // Capture failures must not change the player's return or exception.
    }
  }

  // Some modes route to another activity or a WebView instead of N(Stream).
  select.implementation = function (stream, option) {
    try {
      emit({
        type: 'yatv-player-selection',
        capturedAt: new Date().toISOString(),
        stream: describeStream(stream),
      });
    } catch (error) {
      emit({ type: 'yatv-capture-error', message: String(error) });
    }
    return select.call(this, stream, option);
  };

  prepare.implementation = function (stream) {
    const capture = {
      type: 'yatv-player-stream',
      capturedAt: new Date().toISOString(),
      prepared: false,
    };

    try {
      capture.stream = describeStream(stream);
    } catch (error) {
      capture.metadataError = String(error);
    }

    try {
      const result = prepare.call(this, stream);
      capture.prepared = true;
      try {
        capture.playback = {
          url: text(urlField.get(this)),
          userAgent: text(agentField.get(this)),
          headers: capture.stream?.headers ?? null,
        };
      } catch (error) {
        capture.playbackCaptureError = String(error);
      }
      return result;
    } catch (error) {
      capture.playerError = String(error);
      throw error;
    } finally {
      emit(capture);
    }
  };

  console.log('[capture] Ready. Reopen a channel or select another stream quality.');
});
