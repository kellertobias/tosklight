import SwiftUI

struct SwitchBank: View {
    let address: Int
    @Binding var convention: DIPConvention

    var body: some View {
        VStack(alignment: .leading, spacing: 15) {
            HStack {
                Caption("DIP switches")
                Spacer()
                Text("DMX \(address)").font(.headline.monospacedDigit()).foregroundStyle(Color.signal)
            }
            if let active = convention.switches(for: address) {
                HStack(spacing: 5) {
                    VStack(alignment: .leading, spacing: 0) {
                        Text("ON").foregroundStyle(Color.signal)
                        Spacer()
                        Text("OFF").foregroundStyle(Color.soft)
                    }.font(.caption2.bold()).frame(height: 60).padding(.bottom, 2)
                    ForEach(1...9, id: \.self) { number in
                        let on = active.contains(number)
                        VStack(spacing: 7) {
                            Text(String(number)).font(.callout.monospacedDigit().bold())
                            RoundedRectangle(cornerRadius: 5)
                                .fill(on ? Color.signal.opacity(0.18) : Color.base)
                                .frame(height: 66)
                                .overlay(alignment: on ? .top : .bottom) {
                                    RoundedRectangle(cornerRadius: 3)
                                        .fill(on ? Color.signal : Color.soft)
                                        .frame(height: 26).padding(3)
                                }
                            Text(String(1 << (number - 1))).font(.caption2.monospacedDigit())
                                .foregroundStyle(Color.soft).lineLimit(1).minimumScaleFactor(0.7)
                        }
                        .frame(maxWidth: .infinity)
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel("Switch \(number), \(on ? "on" : "off")")
                    }
                }
                Text(active.isEmpty ? "All switches OFF" : "ON   " + active.map(String.init).joined(separator: "  ·  "))
                    .font(.headline.monospacedDigit()).foregroundStyle(Color.signal)
                    .frame(maxWidth: .infinity, minHeight: 34)
                    .background(Color.signal.opacity(0.09), in: RoundedRectangle(cornerRadius: 8))
            } else {
                Label("Nine switches can encode up to 511. Check the fixture manual for address 512.", systemImage: "exclamationmark.triangle")
                    .foregroundStyle(Color.amber).fixedSize(horizontal: false, vertical: true)
            }
            Picker("Address convention", selection: $convention) {
                ForEach(DIPConvention.allCases, id: \.self) { method in Text(method.rawValue).tag(method) }
            }.pickerStyle(.segmented)
            Text(convention == .direct
                 ? "Add the weights below the switches. Follow the ON mark on the fixture."
                 : "Use only if all switches OFF means address 1 on this fixture.")
                .font(.footnote).foregroundStyle(Color.soft).fixedSize(horizontal: false, vertical: true)
        }.padding(15).background(Color.panel, in: RoundedRectangle(cornerRadius: 16))
    }
}

struct AddressCalculator: View {
    @Binding var convention: DIPConvention
    @State private var entry = "1"
    @State private var replace = true
    private var address: Int? {
        guard let value = Int(entry), (1...512).contains(value) else { return nil }
        return value
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 13) {
                HStack {
                    Button { step(-1) } label: { Image(systemName: "minus") }
                        .buttonStyle(DeskButton()).frame(width: 56).accessibilityLabel("Previous address")
                        .disabled((address ?? 1) <= 1)
                    VStack(spacing: 3) {
                        Caption("Start address")
                        Text(entry.isEmpty ? "—" : entry).font(.system(size: 42, weight: .bold, design: .monospaced))
                            .foregroundStyle(address == nil ? Color.amber : .white)
                    }.frame(maxWidth: .infinity)
                    Button { step(1) } label: { Image(systemName: "plus") }
                        .buttonStyle(DeskButton()).frame(width: 56).accessibilityLabel("Next address")
                        .disabled((address ?? 512) >= 512)
                }.padding(.top, 6)
                // Keep the keypad stationary while clearing or correcting an address.
                SwitchBank(address: address ?? 1, convention: $convention)
                    .opacity(address == nil ? 0 : 1)
                    .accessibilityHidden(address == nil)
                    .allowsHitTesting(address != nil)
                    .overlay {
                        if address == nil {
                            ContentUnavailableView("Enter an address from 1 to 512", systemImage: "number")
                        }
                    }
                Grid(horizontalSpacing: 10, verticalSpacing: 9) {
                    ForEach([["1","2","3"], ["4","5","6"], ["7","8","9"], ["Clear","0","⌫"]], id: \.self) { row in
                        GridRow {
                            ForEach(row, id: \.self) { key in
                                Button { enter(key) } label: {
                                    Text(key).font(.system(size: key == "Clear" ? 17 : 23, weight: .semibold, design: .rounded))
                                        .frame(minHeight: 52)
                                }
                                .accessibilityLabel(key == "⌫" ? "Delete digit" : key)
                                .buttonStyle(DeskButton(ink: key == "Clear" ? .amber : key == "⌫" ? .signal : .white))
                            }
                        }
                    }
                }
            }.padding(.bottom, 12)
        }
    }

    private func step(_ delta: Int) {
        guard let address, (1...512).contains(address + delta) else { return }
        entry = String(address + delta)
        replace = true
    }

    private func enter(_ key: String) {
        switch key {
        case "Clear": entry = ""
        case "⌫": entry = String(entry.dropLast())
        default:
            if replace || entry.count == 3 || entry == "0" { entry = "" }
            entry += key
        }
        replace = false
    }
}
