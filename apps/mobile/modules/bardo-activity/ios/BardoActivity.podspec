Pod::Spec.new do |s|
  s.name = 'BardoActivity'
  s.version = '1.0.0'
  s.summary = 'Actividad en vivo de las notas de voz de Bardo'
  s.license = 'MIT'
  s.author = 'Bardo'
  s.homepage = 'https://bardo-discord.bardo-discord.workers.dev'
  s.platforms = { :ios => '26.0' }
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
  s.swift_version = '5.0'
end
