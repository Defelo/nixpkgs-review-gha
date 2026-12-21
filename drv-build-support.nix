{
  configPath,
  drvGraphPath,
  toBuildPath ? null,
}:

let
  importJSON = path: builtins.fromJSON (builtins.readFile path);
  pipe = builtins.foldl' (acc: f: f acc);
  flip =
    f: x: y:
    f y x;
  unique = flip pipe [
    (map (x: {
      name = x;
      value = null;
    }))
    builtins.listToAttrs
    builtins.attrNames
  ];

  config = builtins.mapAttrs (_: { value, ... }: value) (importJSON configPath);
  graph = (importJSON drvGraphPath).derivations;

  systems = [ config.system ] ++ config.extra-platforms;
  features = config.system-features;

  # Derivations that still need a build, from `nix build --dry-run`.  Without
  # the list, every derivation counts as one that needs a build.
  toBuild =
    if toBuildPath == null then
      null
    else
      builtins.listToAttrs (
        map (name: {
          inherit name;
          value = null;
        }) (importJSON toBuildPath)
      );
  needsBuild = drvPath: toBuild == null || toBuild ? ${drvPath};

  drvAttr = drv: name: drv.structuredAttrs.${name} or drv.env.${name} or null;

  # With sandbox = true, Nix refuses to build a derivation that sets a sandbox
  # profile or __noChroot, which only a relaxed sandbox allows.  A derivation
  # whose outputs come from a binary cache does not need a build, so it does
  # not count.
  sandboxAllows =
    drvPath: drv:
    config.sandbox != true
    || !needsBuild drvPath
    || (
      builtins.elem (drvAttr drv "__sandboxProfile") [
        null
        ""
      ]
      && !builtins.elem (drvAttr drv "__noChroot") [
        true
        "1"
      ]
    );

  toList =
    x:
    if builtins.isList x then
      x
    else if builtins.isString x then
      pipe x [
        (builtins.split "([^[:space:]]+)")
        (builtins.filter builtins.isList)
        (map builtins.head)
      ]
    else
      [ ];

  requiredFeatures =
    drv:
    pipe
      [
        drv.env or { }
        drv.structuredAttrs or { }
      ]
      [
        (builtins.concatMap (x: toList x.requiredSystemFeatures or [ ]))
        unique
      ];

  result = builtins.mapAttrs (drvPath: drv: rec {
    inherit (drv) system;
    requiredSystemFeatures = requiredFeatures drv;
    systemSupported = system == "builtin" || builtins.elem system systems;
    featuresSupported = builtins.all (flip builtins.elem features) requiredSystemFeatures;
    sandboxSupported = sandboxAllows drvPath drv;
    dependenciesSupported = builtins.all (input: result.${input}.supported) (
      builtins.attrNames drv.inputs.drvs
    );
    supported = systemSupported && featuresSupported && sandboxSupported && dependenciesSupported;
  }) graph;
in

result
