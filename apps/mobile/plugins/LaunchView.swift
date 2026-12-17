// Expo ha creado la vista de espera. Se retira junto con ella, sin otra ventana.
  override func customize(_ rootView: UIView) {
    super.customize(rootView)
    guard let surface = rootView as? RCTSurfaceHostingProxyRootView,
          let splash = surface.loadingView as UIView? else { return }

    let defaults = UserDefaults.standard
    let preference = defaults.string(forKey: "BardoLaunchTheme") ?? "dark"
    let light = preference == "light" || (preference == "system" && rootView.traitCollection.userInterfaceStyle == .light)
    guard let file = NSDataAsset(name: light ? "BardoLaunchLight" : "BardoLaunchDark"),
          let animation = try? JSONDecoder().decode(LottieAnimation.self, from: file.data) else { return }

    let view = LottieAnimationView(animation: animation, configuration: LottieConfiguration(renderingEngine: .mainThread))
    view.frame = splash.bounds
    view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.contentMode = .center
    view.backgroundBehavior = .pause
    view.isUserInteractionEnabled = false
    view.accessibilityElementsHidden = true
    splash.backgroundColor = light
      ? UIColor(red: 251/255, green: 249/255, blue: 253/255, alpha: 1)
      : UIColor(red: 22/255, green: 21/255, blue: 28/255, alpha: 1)
    splash.addSubview(view)
    if UIAccessibility.isReduceMotionEnabled {
      view.currentFrame = 33
      return
    }
    // Dominio volátil, válido solo en este proceso. RN retoma la misma fase.
    defaults.register(defaults: ["BardoLaunchEpoch": Date().timeIntervalSince1970 * 1000])
    view.play(fromFrame: 0, toFrame: 33, loopMode: .playOnce) { [weak view] finished in
      guard finished, let view, view.window != nil else { return }
      view.play(fromFrame: 33, toFrame: 93, loopMode: .loop)
    }
  }
