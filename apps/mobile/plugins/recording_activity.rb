# La extensión es SwiftUI puro. No enlaza React Native, Pods ni App Groups.
require 'xcodeproj'
project = Xcodeproj::Project.open(File.join(__dir__, '../ios/Bardo.xcodeproj'))
app = project.targets.find { |target| target.name == 'Bardo' }
name = 'BardoRecording'
unless project.targets.any? { |target| target.name == name }
  widget = project.new_target(:app_extension, name, :ios, '26.0')
  group = project.main_group.new_group(name, '../modules/bardo-activity')
  %w[ios/RecordingAttributes.swift widget/RecordingWidget.swift].each do |path|
    widget.source_build_phase.add_file_reference(group.new_file(path))
  end
  widget.build_configurations.each do |config|
    config.build_settings.merge!({
      'PRODUCT_BUNDLE_IDENTIFIER' => 'app.bardo.mobile.recording',
      'PRODUCT_NAME' => name, 'SWIFT_VERSION' => '5.0',
      'TARGETED_DEVICE_FAMILY' => '1,2', 'SKIP_INSTALL' => 'YES',
      'INFOPLIST_FILE' => '../modules/bardo-activity/widget/Info.plist',
      'APPLICATION_EXTENSION_API_ONLY' => 'YES',
      'CODE_SIGN_STYLE' => 'Automatic',
      'LD_RUNPATH_SEARCH_PATHS' => '$(inherited) @executable_path/Frameworks @executable_path/../../Frameworks'
    })
  end
  app.add_dependency(widget)
  embed = app.new_copy_files_build_phase('Embed App Extensions')
  embed.dst_subfolder_spec = '13'
  embed.add_file_reference(widget.product_reference).settings = { 'ATTRIBUTES' => ['RemoveHeadersOnCopy'] }
  app.build_phases.move(embed, 0)
  project.save
end
